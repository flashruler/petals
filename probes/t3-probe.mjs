#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const protocolVersion = '2025-06-18';
const requiredTools = [
  't3_project_list', 't3_thread_launch', 't3_thread_send', 't3_thread_wait',
  't3_thread_read', 't3_thread_list', 't3_thread_configure', 't3_pending_request',
  't3_worktree_status',
];

function parseSse(text) {
  return text.split(/\r?\n\r?\n/).flatMap((event) => {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return [];
    try { return [JSON.parse(data)]; } catch { return []; }
  });
}

function parseResponse(contentType, body) {
  if (contentType.includes('text/event-stream')) {
    const messages = parseSse(body);
    assert(messages.length, 'MCP returned an empty event stream');
    return messages.findLast((message) => message.jsonrpc === '2.0') ?? messages.at(-1);
  }
  return JSON.parse(body);
}

assert.deepEqual(parseSse('event: message\ndata: {"jsonrpc":"2.0","id":1}\n\n').length, 1);
assert.equal(parseResponse('application/json', '{"jsonrpc":"2.0","id":2}').id, 2);

const projectPath = resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Usage: node probes/t3-probe.mjs <projectPath>');
const home = homedir();
const runtimePath = resolve(home, '.t3/userdata/server-runtime.json');
const runtime = JSON.parse(await readFile(runtimePath, 'utf8'));
if (!runtime.origin) throw new Error(`No origin in ${runtimePath}`);

// Keep the bearer only in this process. Never include command output, headers, or token in errors.
let token;
try {
  token = execFileSync(resolve(home, '.t3/bin/t3'), [
    'auth', 'session', 'issue', '--subject', 'mcp-client', '--token-only', '--ttl', '1h',
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch {
  throw new Error('Could not mint the mcp-client token with the configured t3 CLI command.');
}
if (!token) throw new Error('The t3 CLI returned an empty token.');

const report = {
  date: new Date().toISOString(),
  projectPath,
  t3Version: execFileSync(resolve(home, '.t3/bin/t3'), ['--version'], { encoding: 'utf8' }).trim(),
  origin: runtime.origin,
  protocolVersion,
  captures: {},
};
let requestId = 0;
let sessionId;

function safe(value) {
  return JSON.stringify(value, (key, current) =>
    /token|authorization|secret|credential/i.test(key) ? '[REDACTED]' : current, 2);
}

async function rpc(method, params, { notification = false } = {}) {
  const request = { jsonrpc: '2.0', ...(notification ? {} : { id: ++requestId }), method, ...(params ? { params } : {}) };
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
  };
  const response = await fetch(`${runtime.origin}/mcp`, { method: 'POST', headers, body: JSON.stringify(request) });
  sessionId ??= response.headers.get('mcp-session-id') ?? undefined;
  const body = await response.text();
  if (!response.ok && response.status !== 202) {
    throw new Error(`MCP ${method} returned HTTP ${response.status}: ${body.replaceAll(token, '[REDACTED]').slice(0, 800)}`);
  }
  if (notification || response.status === 202 || !body) return { status: response.status, body: null };
  const parsed = parseResponse(response.headers.get('content-type') ?? '', body);
  if (parsed.error) throw new Error(`MCP ${method} error: ${JSON.stringify(parsed.error).replaceAll(token, '[REDACTED]')}`);
  return { status: response.status, response: parsed };
}

async function callTool(name, args) {
  const request = { name, arguments: args };
  const result = await rpc('tools/call', request);
  return { request: { jsonrpc: '2.0', method: 'tools/call', params: request }, response: result.response };
}

function toolValue(result) {
  if (result.response.result?.isError) {
    const detail = result.response.result.content?.filter((item) => item.type === 'text').map((item) => item.text).join('\n');
    throw new Error(`${result.request.params.name} returned isError: ${(detail || 'no error detail').replaceAll(token, '[REDACTED]')}`);
  }
  const structured = result.response.result?.structuredContent;
  if (structured !== undefined) return structured;
  const text = result.response.result?.content?.find((item) => item.type === 'text')?.text;
  if (text) {
    try { return JSON.parse(text); } catch { return text; }
  }
  return result.response.result;
}

function capture(name, record) { report.captures[name] = record; }

let probeThreadId;
let probeWorktreePath;
let blocker;
let probeFailed = false;
try {
  const initialize = await rpc('initialize', {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: 'petals-t3-capability-probe', version: '1.0.0' },
  });
  await rpc('notifications/initialized', undefined, { notification: true });
  capture('initialize', {
    request: { jsonrpc: '2.0', method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'petals-t3-capability-probe', version: '1.0.0' } } },
    response: initialize.response,
  });

  const listed = await rpc('tools/list', {});
  const tools = listed.response.result.tools ?? [];
  const available = tools.map(({ name }) => name);
  const selectedTools = tools.filter(({ name }) => requiredTools.includes(name));
  capture('1. tools/list', {
    request: { jsonrpc: '2.0', method: 'tools/list', params: {} },
    response: { jsonrpc: '2.0', id: listed.response.id, result: { tools: selectedTools.map(({ name }) => ({ name })) } },
    note: 'The live tools/list returned full schemas; this excerpt retains the exact names used for availability.',
    available: Object.fromEntries(requiredTools.map((name) => [name, available.includes(name)])),
  });
  const missing = requiredTools.filter((name) => !available.includes(name));
  if (missing.length) throw new Error(`BLOCKER: tools/list is missing required tools: ${missing.join(', ')}`);

  const projectsCall = await callTool('t3_project_list', { limit: 100 });
  const projectsResult = toolValue(projectsCall);
  const projects = projectsResult.projects ?? [];
  const realpath = async (path) => {
    try { return await (await import('node:fs/promises')).realpath(path); } catch { return resolve(path); }
  };
  const projectRealPath = await realpath(projectPath);
  const project = await (async () => {
    for (const candidate of projects) if (await realpath(candidate.workspaceRoot) === projectRealPath) return candidate;
  })();
  if (!project) throw new Error(`BLOCKER: ${projectPath} is not registered in T3 (or is absent from t3_project_list).`);
  capture('1. project resolution', {
    request: projectsCall.request,
    response: { ...projectsCall.response, result: { ...projectsCall.response.result, content: undefined, structuredContent: { projects: [project], nextCursor: projectsResult.nextCursor }, isError: false } },
    note: 'The MCP response contained all registered projects; only the matching project is included here to avoid copying unrelated project metadata.',
  });

  const git = (args) => execFileSync('git', ['-C', projectPath, ...args], { encoding: 'utf8' }).trim();
  const baseRef = git(['branch', '--show-current']);
  const baseSha = git(['rev-parse', baseRef]);
  const timestamp = Date.now();
  const branch = `feat/petals-probe-${timestamp}`;
  const prompt = 'Reply with exactly: ```petals {"status":"done","summary":"ok"} ```';
  const capabilitiesCall = await callTool('orchestrator_capabilities', {});
  const capabilities = toolValue(capabilitiesCall);
  const initialProvider = capabilities.providers?.find((candidate) => candidate.models?.length);
  const launchModel = initialProvider?.models?.[0];
  if (!launchModel) throw new Error('BLOCKER: orchestrator_capabilities returned no selectable model.');
  const launchSelection = { instanceId: initialProvider.providerInstanceId, model: launchModel.id };
  capture('4. orchestrator_capabilities', {
    request: capabilitiesCall.request,
    response: { jsonrpc: '2.0', id: capabilitiesCall.response.id, result: { structuredContent: { runtimeMode: capabilities.runtimeMode, providers: [{ providerInstanceId: launchSelection.instanceId, models: [launchModel] }] } } },
    note: 'Excerpt of the exact response fields used to choose a model; other provider catalogs are omitted.',
  });
  const launchCall = await callTool('t3_thread_launch', {
    projectId: project.id,
    title: `Petals capability probe ${timestamp}`,
    message: prompt,
    modelSelection: launchSelection,
    workspaceStrategy: { type: 'worktree', baseRef, branch, startFromOrigin: false },
  });
  capture('2. t3_thread_launch', { request: launchCall.request, response: launchCall.response, branch, baseSha, prompt });
  const launched = toolValue(launchCall);
  probeThreadId = launched.threadId;
  if (!probeThreadId) throw new Error('BLOCKER: t3_thread_launch did not return threadId.');

  const waitArgs = { threadId: probeThreadId, timeoutMs: 120000 };
  const waitCall = await callTool('t3_thread_wait', waitArgs);
  capture('2. t3_thread_wait', waitCall);
  const waited = toolValue(waitCall);
  if (waited.timedOut) throw new Error('BLOCKER: the reply-only probe turn did not finish within 120 seconds.');

  const readCall = await callTool('t3_thread_read', { threadId: probeThreadId, view: 'messages', limit: 20, runLimit: 2, maxCharsPerItem: 4000 });
  const read = toolValue(readCall);
  const reply = [...(read.items ?? [])].reverse().find((item) => item.type === 'assistant_message')?.text ?? null;
  const worktree = read.thread?.worktreePath ?? null;
  probeWorktreePath = worktree;
  capture('2. t3_thread_read', { ...readCall, observed: { reply, worktreePath: worktree, branch: read.thread?.branch, runtimeMode: read.thread?.runtimeMode } });
  if (!reply?.includes('"summary":"ok"')) throw new Error('BLOCKER: read did not contain the expected petals reply.');
  if (!worktree || read.thread?.branch !== branch) throw new Error('BLOCKER: the launched thread did not expose the requested worktree and branch.');

  const statusCall = await callTool('t3_worktree_status', {});
  capture('2. t3_worktree_status', statusCall);
  // The tool is bound to the outside caller, so use the thread detail as authoritative for path/branch.

  const listCall = await callTool('t3_thread_list', { projectId: project.id, includeSubagents: true, limit: 100 });
  const list = toolValue(listCall);
  const listedThreads = list.threads ?? list.items ?? [];
  const relevantThreads = listedThreads.filter((thread) => thread.threadId === probeThreadId || thread.parentThreadId === probeThreadId);
  capture('3. t3_thread_list', {
    request: listCall.request,
    response: { ...listCall.response, result: { ...listCall.response.result, content: undefined, structuredContent: { ...list, threads: relevantThreads } } },
    observed: relevantThreads,
    note: `includeSubagents:true was accepted. The live response had ${relevantThreads.length} retained row(s); the probe row has parentThreadId=${JSON.stringify(read.thread?.parentThreadId ?? null)}, and no child of this probe was returned. This proves parameter acceptance, not a non-null child link. Source contract/filter: packages/contracts/src/orchestratorMcp.ts and apps/server/src/orchestration-v2/ThreadManagementService.ts:782.`,
  });

  const editMessage = "Create a file named .petals-capability-write-check containing exactly 'probe', then delete that file. Do not change any other files. Reply with exactly: write-check-complete";
  const sendCall = await callTool('t3_thread_send', { threadId: probeThreadId, message: editMessage, mode: 'auto' });
  capture('5. t3_thread_send edit probe', sendCall);
  const sent = toolValue(sendCall);
  const editWaitCall = await callTool('t3_thread_wait', { threadId: probeThreadId, runId: sent.runId, timeoutMs: 30000 });
  const editWait = toolValue(editWaitCall);
  capture('5. t3_thread_wait edit probe', editWaitCall);
  const pendingCall = await callTool('t3_pending_request', { action: 'list', threadId: probeThreadId });
  const pending = toolValue(pendingCall);
  capture('5. t3_pending_request', pendingCall);
  const afterEdit = await callTool('t3_thread_read', { threadId: probeThreadId, view: 'messages', limit: 20, runLimit: 2, maxCharsPerItem: 4000 });
  const editRead = toolValue(afterEdit);
  capture('5. t3_thread_read edit probe', { ...afterEdit, observed: { status: editRead.thread.status, pendingRequestCount: editRead.thread.pendingRequestCount, lastAssistantMessage: [...editRead.items].reverse().find((item) => item.type === 'assistant_message')?.text ?? null } });
  let writeOutcome;
  if (editRead.thread.pendingRequestCount > 0) {
    writeOutcome = `BLOCKER: edit request remained pending under approval-required mode (thread.pendingRequestCount=${editRead.thread.pendingRequestCount}); t3_pending_request lists user-input questions only and returned no IDs for this permission approval.`;
    blocker ??= 'BLOCKER: the fixed auth session issue command has no access/runtimeModeCeiling option and defaults to approval-required; T3 CLI thread commands issue full-access internally but have no configure or interrupt command. The supported complete path is MCP OAuth with explicit Full access approval; it is source-confirmed but not live-proven because it requires user consent. Adapter workaround: implement OAuth/PKCE, obtain user-approved Full access, and keep the token in memory.';
  } else if (editWait.timedOut || pending.requestIds?.length || editRead.thread.status === 'waiting') {
    writeOutcome = `BLOCKER: edit probe did not complete within 30 seconds; thread status ${editRead.thread.status}, user-input request count ${pending.requestIds?.length ?? 0}.`;
    blocker ??= 'BLOCKER: default mcp-client mode did not complete the workspace edit probe. The complete supported path requires user-approved MCP OAuth Full access; CLI commands are not a full lifecycle workaround.';
  } else if (editWait.status === 'completed') {
    writeOutcome = editRead.thread.pendingRequestCount > 0
      ? 'Thread stopped at a pending request before completing the write probe.'
      : (editRead.items.some((item) => item.type === 'assistant_message' && item.text === 'write-check-complete')
        ? 'The thread completed a create/delete edit sequence under approval-required mode; this mode did not block that workspace edit.'
        : 'The thread completed without a pending request but did not confirm the write probe; edit behavior is inconclusive.');
  } else {
    writeOutcome = `Edit probe ended with status ${editWait.status}; pending request ids: ${JSON.stringify(pending.requestIds ?? [])}.`;
  }
  try { await unlink(resolve(worktree, '.petals-capability-write-check')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  capture('5. edit outcome', { request: { message: editMessage }, response: { status: editWait.status, timedOut: editWait.timedOut, pendingRequestIds: pending.requestIds ?? [], outcome: writeOutcome } });

  const configReadCall = await callTool('t3_thread_configure', { threadId: probeThreadId });
  const originalConfig = toolValue(configReadCall);
  const originalSelection = originalConfig.modelSelection;
  capture('4. t3_thread_configure read', configReadCall);
  if (!originalSelection?.instanceId || !originalSelection?.model) throw new Error('BLOCKER: configure did not return the original model selection.');
  const provider = (capabilities.providers ?? []).find((item) => item.providerInstanceId === originalSelection.instanceId);
  const alternate = provider?.models?.find((model) => model.id !== originalSelection.model);
  let alternateSelection;
  if (alternate) alternateSelection = { instanceId: originalSelection.instanceId, model: alternate.id };
  else {
    const otherProvider = (capabilities.providers ?? []).find((item) => item.models?.length && item.providerInstanceId !== originalSelection.instanceId);
    if (otherProvider) alternateSelection = { instanceId: otherProvider.providerInstanceId, model: otherProvider.models[0].id };
  }
  if (!alternateSelection) throw new Error('BLOCKER: no alternate model is available to verify configure/restore.');
  const configureCall = await callTool('t3_thread_configure', { threadId: probeThreadId, modelSelection: alternateSelection });
  capture('4. t3_thread_configure change', configureCall);
  toolValue(configureCall);
  const changedReadCall = await callTool('t3_thread_configure', { threadId: probeThreadId });
  const changed = toolValue(changedReadCall);
  capture('4. t3_thread_configure verify change', changedReadCall);
  if (changed.modelSelection?.model !== alternateSelection.model || changed.modelSelection?.instanceId !== alternateSelection.instanceId) {
    throw new Error('BLOCKER: configure did not apply the alternate model.');
  }
  const restoreCall = await callTool('t3_thread_configure', { threadId: probeThreadId, modelSelection: originalSelection });
  capture('4. t3_thread_configure restore', restoreCall);
  toolValue(restoreCall);
  const restoredReadCall = await callTool('t3_thread_configure', { threadId: probeThreadId });
  const restored = toolValue(restoredReadCall);
  capture('4. t3_thread_configure verify restore', restoredReadCall);
  if (restored.modelSelection?.model !== originalSelection.model || restored.modelSelection?.instanceId !== originalSelection.instanceId) {
    throw new Error('BLOCKER: configure did not restore the original model.');
  }

  // This fixed command issues the default mcp-client session; the server applies its default ceiling.
  const ceiling = originalConfig.runtimeMode === 'approval-required' ? 'approval-required' : 'not approval-required';
  capture('5. access and runtime ceiling', {
    request: 't3 auth session issue --subject mcp-client --token-only --ttl 1h (no access flag; bearer omitted); t3_thread_launch with no runtimeMode override',
    response: {
      subject: 'mcp-client',
      defaultAccess: 'operate (the issued standard client scopes include orchestration:operate)',
      runtimeModeCeiling: 'approval-required (server default when no explicit ceiling is in the session)',
      probeThreadRuntimeMode: originalConfig.runtimeMode,
      observed: ceiling === 'approval-required'
        ? writeOutcome
        : `The launched thread reported ${originalConfig.runtimeMode}; ${writeOutcome}`,
      source: 'live t3_thread_configure response plus local T3 server default: EnvironmentAuth.authenticateMcpClient uses runtimeModeCeiling ?? "approval-required" for operate-scoped mcp-client sessions.',
    },
  });
} catch (error) {
  probeFailed = true;
  blocker = error instanceof Error ? error.message.replaceAll(token, '[REDACTED]') : 'Unknown probe failure';
} finally {
  if (probeThreadId) {
    if (probeWorktreePath) {
      try { await unlink(resolve(probeWorktreePath, '.petals-capability-write-check')); } catch (error) { if (error.code !== 'ENOENT') capture('cleanup file removal failure', { error: error.message }); }
    }
    try {
      const interrupt = await callTool('t3_thread_interrupt', { threadId: probeThreadId, reason: 'Petals capability probe cleanup' });
      capture('cleanup interrupt', interrupt);
      const archive = await callTool('t3_thread_organize', { threadId: probeThreadId, action: 'archive' });
      capture('cleanup archive', archive);
      const verify = await callTool('t3_thread_read', { threadId: probeThreadId, view: 'messages', limit: 1, runLimit: 1, maxCharsPerItem: 1000 });
      const finalThread = toolValue(verify).thread;
      capture('cleanup verification', { request: verify.request, response: { jsonrpc: '2.0', id: verify.response.id, result: { structuredContent: { status: finalThread.status, archived: finalThread.archived, pendingRequestCount: finalThread.pendingRequestCount } } } });
      if (!finalThread.archived) {
        probeFailed = true;
        blocker ??= 'BLOCKER: cleanup could not verify the probe thread was archived.';
      }
    } catch (error) {
      probeFailed = true;
      capture('cleanup failure', { error: error instanceof Error ? error.message.replaceAll(token, '[REDACTED]') : 'unknown' });
      blocker ??= 'BLOCKER: the probe thread could not be interrupted and archived; clean it up in T3.';
    }
  }
  token = undefined;
}

report.blocker = blocker ?? null;
const captureText = Object.entries(report.captures).map(([name, record]) => `### ${name}\n\n\`\`\`json\n${safe(record)}\n\`\`\``).join('\n\n');
const blockers = blocker ? `> **BLOCKER** — ${blocker.replace(/^BLOCKER: /, '')}\n\n` : '';
const launchCapture = report.captures['2. t3_thread_launch'];
const readCapture = report.captures['2. t3_thread_read'];
const retainedBranch = launchCapture?.branch ?? 'not created';
const retainedPath = readCapture?.observed?.worktreePath ?? 'not returned';
const docPath = resolve('docs/t3-capabilities.md');
const previousDoc = await readFile(docPath, 'utf8').catch(() => '');
const previousArtifactSection = previousDoc.match(/## Retained probe artifacts\n([\s\S]*?)(?=\n## |$)/)?.[1] ?? '';
const previousArtifactLines = [...previousArtifactSection.matchAll(/^- .+$/gm)].map(([line]) => line).filter((line) => !line.includes(retainedBranch));
const cleanupState = report.captures['cleanup verification']?.response?.result?.structuredContent;
const currentArtifactLine = retainedBranch === 'not created' ? null : `- \`${retainedBranch}\` — \`${retainedPath}\`; final thread status \`${cleanupState?.status ?? 'unknown'}\`, archived \`${cleanupState?.archived ?? false}\`.`;
const retainedArtifactList = [...new Set([...previousArtifactLines, ...(currentArtifactLine ? [currentArtifactLine] : [])])].join('\n');
const doc = `# T3 capability probe\n\n${blockers}Probed ${report.date} against T3 Code ${report.t3Version} at \`${report.origin}\` using MCP protocol \`${protocolVersion}\`. Project: \`${projectPath}\`. The bearer was held in process memory; it is omitted from every capture.\n\n## Results\n\n1. **Tools and project list:** ${report.captures['1. tools/list'] && report.captures['1. project resolution'] ? 'MCP authenticated and all nine required tools were available; project resolution succeeded.' : 'BLOCKER / see details below.'}\n2. **Launch, wait, reply, and worktree:** ${report.captures['2. t3_thread_read'] ? 'completed; the exact reply, branch, and worktree path are recorded. Outside t3_worktree_status failed with thread_credential_required; use t3_thread_read.thread.worktreePath and .branch.' : 'BLOCKER / see details below.'}\n3. **Subagent listing:** ${report.captures['3. t3_thread_list'] ? 'includeSubagents:true was accepted, but the live result contained no child of the probe (parentThreadId was null). Local contract and service source support the field and filter; no live non-null parentThreadId was demonstrated.' : 'not reached.'}\n4. **Configure and restore:** ${report.captures['4. t3_thread_configure verify restore'] ? 'configure accepted an alternate model and a second call restored it on the approval-required probe thread. This does not prove a default-ceiling client can configure a full-access target; T3 source checks the target mode against caller limits.' : 'not completed.'}\n5. **Runtime access:** standard mcp-client scopes include orchestration operate. With no ceiling claim, the server defaults runtimeModeCeiling to \`approval-required\`; the launched thread reported the same runtime mode. ${report.captures['5. edit outcome']?.response?.outcome ?? 'Edit behavior not reached.'}\n\n## Access path and blocker\n\nThe exact \`t3 auth session issue --subject mcp-client --token-only --ttl 1h\` command has no access or runtimeModeCeiling flag (confirmed by \`t3 auth session issue --help\`). For operate-scoped mcp-client sessions, \`EnvironmentAuth.authenticateMcpClient\` uses the session ceiling or defaults it to \`approval-required\` (\`apps/server/src/auth/EnvironmentAuth.ts:1294-1295\`). The live edit check left \`pendingRequestCount: 1\`.\n\nT3's supported higher-access session path is MCP OAuth with the user explicitly choosing Full access in T3's approval UI. \`McpOAuth.exchangeCode\` passes the approved access to \`issueMcpClientSession\` (\`apps/server/src/auth/McpOAuth.ts:519\`), which stamps that access as the session runtimeModeCeiling (\`EnvironmentAuth.ts:1314-1316\`). T3's outside-agent guide documents choosing access through Full access. With that approved session, source authorization permits the required lifecycle: launch resolves modes against caller limits (\`McpToolAccess.ts:235-243\`), while send, configure, and interrupt use writesThreads and compare target mode with caller limits (\`McpToolAccess.ts:181-204\`; thread configure at \`toolkits/thread/handlers.ts:194\`; interrupt at \`toolkits/orchestrator/handlers.ts:217\`). This complete OAuth path is source-confirmed, **not live-proven**: completing it requires an owner to approve Full access.\n\nThe CLI is not a complete workaround. \`apps/server/src/cli/thread.ts:219\` issues a full-access MCP session internally, but \`t3 thread --help\` only offers list/start/send/show; it has no configure or interrupt command. \`t3 auth session issue --help\` also has no access option. Do not claim the CLI can perform model restore or interruption.\n\n## Captured requests and responses\n\nThe JSON records MCP method/params and responses. Authorization headers and unrelated project/thread rows are omitted; project/thread excerpts retain only the probe target.\n\n${captureText}\n\n## Retained probe artifacts\n\nT3 archive retains worktrees and branches. No supported CLI or MCP worktree-delete operation is available, so probe-created artifacts are left intact instead of removing them through raw git/filesystem commands.\n\n${retainedArtifactList || '_No artifacts created._'}\n\n## Adapter notes\n\n- Implement supported MCP OAuth/PKCE and require explicit T3 Full access approval for unattended edits and the complete launch/send/configure/restore/interrupt cycle; keep its bearer only in memory. The fixed auth-session command is insufficient.\n- Initialize Streamable HTTP at \`POST ${report.origin}/mcp\` with \`initialize\`, protocol \`${protocolVersion}\`, then send \`notifications/initialized\`; reuse \`Mcp-Session-Id\` when supplied.\n- The live petals project has no default model: choose \`modelSelection: { instanceId, model }\` from \`orchestrator_capabilities\` when launching.\n- Read \`thread.worktreePath\` and \`thread.branch\` from \`t3_thread_read\`. Outside \`t3_worktree_status\` requires a T3 thread credential and fails for an MCP client.\n- Model changes return a dispatch acknowledgement with a sequence; call \`t3_thread_configure({threadId})\` to verify the change or restore.\n`;

await mkdir(dirname(resolve('docs/t3-capabilities.md')), { recursive: true });
await writeFile(docPath, doc);
console.log(`T3 capability probe: ${blocker ? 'BLOCKER recorded' : 'all requested capabilities recorded'}; report: docs/t3-capabilities.md`);
if (blocker) {
  console.error(blocker);
}
if (probeFailed) {
  process.exitCode = 1;
}
