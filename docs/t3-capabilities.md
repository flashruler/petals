# T3 capability probe

> **BLOCKER** — the fixed auth session issue command has no access/runtimeModeCeiling option and defaults to approval-required; T3 CLI thread commands issue full-access internally but have no configure or interrupt command. The supported complete path is MCP OAuth with explicit Full access approval; it is source-confirmed but not live-proven because it requires user consent. Adapter workaround: implement OAuth/PKCE, obtain user-approved Full access, and keep the token in memory.

Probed 2026-10-30T16:15:10.557Z against T3 Code t3 v0.1.3 at `http://127.0.0.1:3773` using MCP protocol `2025-06-18`. Project: `/Users/jaybuens/dev/petals`. The bearer was held in process memory; it is omitted from every capture.

## Results

1. **Tools and project list:** MCP authenticated and all nine required tools were available; project resolution succeeded.
2. **Launch, wait, reply, and worktree:** completed; the exact reply, branch, and worktree path are recorded. Outside t3_worktree_status failed with thread_credential_required; use t3_thread_read.thread.worktreePath and .branch.
3. **Subagent listing:** includeSubagents:true was accepted, but the live result contained no child of the probe (parentThreadId was null). Local contract and service source support the field and filter; no live non-null parentThreadId was demonstrated.
4. **Configure and restore:** configure accepted an alternate model and a second call restored it on the approval-required probe thread. This does not prove a default-ceiling client can configure a full-access target; T3 source checks the target mode against caller limits.
5. **Runtime access:** standard mcp-client scopes include orchestration operate. With no ceiling claim, the server defaults runtimeModeCeiling to `approval-required`; the launched thread reported the same runtime mode. BLOCKER: edit request remained pending under approval-required mode (thread.pendingRequestCount=1); t3_pending_request lists user-input questions only and returned no IDs for this permission approval.

## Access path and blocker

The exact `t3 auth session issue --subject mcp-client --token-only --ttl 1h` command has no access or runtimeModeCeiling flag (confirmed by `t3 auth session issue --help`). For operate-scoped mcp-client sessions, `EnvironmentAuth.authenticateMcpClient` uses the session ceiling or defaults it to `approval-required` (`apps/server/src/auth/EnvironmentAuth.ts:1294-1295`). The live edit check left `pendingRequestCount: 1`.

T3's supported higher-access session path is MCP OAuth with the user explicitly choosing Full access in T3's approval UI. `McpOAuth.exchangeCode` passes the approved access to `issueMcpClientSession` (`apps/server/src/auth/McpOAuth.ts:519`), which stamps that access as the session runtimeModeCeiling (`EnvironmentAuth.ts:1314-1316`). T3's outside-agent guide documents choosing access through Full access. With that approved session, source authorization permits the required lifecycle: launch resolves modes against caller limits (`McpToolAccess.ts:235-243`), while send, configure, and interrupt use writesThreads and compare target mode with caller limits (`McpToolAccess.ts:181-204`; thread configure at `toolkits/thread/handlers.ts:194`; interrupt at `toolkits/orchestrator/handlers.ts:217`). This complete OAuth path is source-confirmed, **not live-proven**: completing it requires an owner to approve Full access.

The CLI is not a complete workaround. `apps/server/src/cli/thread.ts:219` issues a full-access MCP session internally, but `t3 thread --help` only offers list/start/send/show; it has no configure or interrupt command. `t3 auth session issue --help` also has no access option. Do not claim the CLI can perform model restore or interruption.

## Captured requests and responses

The JSON records MCP method/params and responses. Authorization headers and unrelated project/thread rows are omitted; project/thread excerpts retain only the probe target.

### initialize

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "initialize",
    "params": {
      "protocolVersion": "2025-06-18",
      "capabilities": {},
      "clientInfo": {
        "name": "petals-t3-capability-probe",
        "version": "1.0.0"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 1,
    "result": {
      "protocolVersion": "2025-06-18",
      "capabilities": {
        "logging": {},
        "tools": {
          "listChanged": true
        },
        "completions": {}
      },
      "serverInfo": {
        "name": "T3 Code",
        "version": "0.1.3"
      }
    }
  }
}
```

### 1. tools/list

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/list",
    "params": {}
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 2,
    "result": {
      "tools": [
        {
          "name": "t3_thread_list"
        },
        {
          "name": "t3_thread_read"
        },
        {
          "name": "t3_thread_send"
        },
        {
          "name": "t3_thread_wait"
        },
        {
          "name": "t3_thread_configure"
        },
        {
          "name": "t3_pending_request"
        },
        {
          "name": "t3_thread_launch"
        },
        {
          "name": "t3_project_list"
        },
        {
          "name": "t3_worktree_status"
        }
      ]
    }
  },
  "note": "The live tools/list returned full schemas; this excerpt retains the exact names used for availability.",
  "available": {
    "t3_project_list": true,
    "t3_thread_launch": true,
    "t3_thread_send": true,
    "t3_thread_wait": true,
    "t3_thread_read": true,
    "t3_thread_list": true,
    "t3_thread_configure": true,
    "t3_pending_request": true,
    "t3_worktree_status": true
  }
}
```

### 1. project resolution

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_project_list",
      "arguments": {
        "limit": 100
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 3,
    "result": {
      "structuredContent": {
        "projects": [
          {
            "id": "d7e6167a-4130-44f6-8db4-163757a91cad",
            "title": "petals",
            "workspaceRoot": "/Users/jaybuens/dev/petals",
            "repositoryIdentity": null,
            "faviconPath": null,
            "projectIcon": null,
            "defaultModelSelection": null,
            "defaultThreadEnvMode": null,
            "autoPull": false,
            "scripts": [],
            "createdAt": "2026-10-30T15:34:58.377Z",
            "updatedAt": "2026-10-30T15:34:58.377Z",
            "deletedAt": null
          }
        ],
        "nextCursor": null
      },
      "isError": false
    }
  },
  "note": "The MCP response contained all registered projects; only the matching project is included here to avoid copying unrelated project metadata."
}
```

### 4. orchestrator_capabilities

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "orchestrator_capabilities",
      "arguments": {}
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 4,
    "result": {
      "structuredContent": {
        "runtimeMode": "approval-required",
        "providers": [
          {
            "providerInstanceId": "codex",
            "models": [
              {
                "id": "gpt-6.1-sol",
                "options": [
                  {
                    "id": "reasoningEffort",
                    "values": [
                      "low",
                      "medium",
                      "high",
                      "xhigh",
                      "max",
                      "ultra"
                    ],
                    "default": "medium"
                  },
                  {
                    "id": "serviceTier",
                    "values": [
                      "default",
                      "priority"
                    ],
                    "default": "default"
                  }
                ]
              }
            ]
          }
        ]
      }
    }
  },
  "note": "Excerpt of the exact response fields used to choose a model; other provider catalogs are omitted."
}
```

### 2. t3_thread_launch

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_launch",
      "arguments": {
        "projectId": "d7e6167a-4130-44f6-8db4-163757a91cad",
        "title": "Petals capability probe 1793376911238",
        "message": "Reply with exactly: ```petals {\"status\":\"done\",\"summary\":\"ok\"} ```",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-sol"
        },
        "workspaceStrategy": {
          "type": "worktree",
          "baseRef": "main",
          "branch": "feat/petals-probe-1793376911238",
          "startFromOrigin": false
        }
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 5,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"link\":\"[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)\",\"projectId\":\"d7e6167a-4130-44f6-8db4-163757a91cad\",\"modelSelection\":{\"instanceId\":\"codex\",\"model\":\"gpt-6.1-sol\"},\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"status\":\"preparing\"}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "link": "[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)",
        "projectId": "d7e6167a-4130-44f6-8db4-163757a91cad",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-sol"
        },
        "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
        "status": "preparing"
      },
      "isError": false
    }
  },
  "branch": "feat/petals-probe-1793376911238",
  "baseSha": "06731cb86c754a52532d9deea5eef4cdb6ab9e04",
  "prompt": "Reply with exactly: ```petals {\"status\":\"done\",\"summary\":\"ok\"} ```"
}
```

### 2. t3_thread_wait

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_wait",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "timeoutMs": 120000
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 6,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"status\":\"completed\",\"timedOut\":false}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
        "status": "completed",
        "timedOut": false
      },
      "isError": false
    }
  }
}
```

### 2. t3_thread_read

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_read",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "view": "messages",
        "limit": 20,
        "runLimit": 2,
        "maxCharsPerItem": 4000
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 7,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"thread\":{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"projectId\":\"d7e6167a-4130-44f6-8db4-163757a91cad\",\"title\":\"Petals capability probe 1793376911238\",\"link\":\"[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)\",\"createdBy\":\"agent\",\"creationSource\":\"mcp\",\"status\":\"completed\",\"latestRunId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"activeRunId\":null,\"providerInstanceId\":\"codex\",\"model\":\"gpt-6.1-sol\",\"runtimeMode\":\"approval-required\",\"interactionMode\":\"default\",\"linkedPullRequest\":null,\"pullRequests\":[],\"titleRegeneration\":null,\"branch\":\"feat/petals-probe-1793376911238\",\"worktreePath\":\"/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376911238\",\"parentThreadId\":null,\"relationshipToParent\":null,\"runCount\":1,\"itemCount\":4,\"pendingRequestCount\":0,\"archived\":false,\"settled\":false,\"settledAt\":null,\"snoozed\":false,\"snoozedUntil\":null,\"createdAt\":\"2026-10-30T16:15:11.270Z\",\"updatedAt\":\"2026-10-30T16:15:18.708Z\"},\"recentRuns\":[{\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"ordinal\":1,\"status\":\"completed\",\"providerInstanceId\":\"codex\",\"model\":\"gpt-6.1-sol\",\"requestedAt\":\"2026-10-30T16:15:11.277Z\",\"startedAt\":\"2026-10-30T16:15:11.969Z\",\"completedAt\":\"2026-10-30T16:15:18.708Z\"}],\"items\":[{\"position\":0,\"visibility\":\"local\",\"sourceThreadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"itemId\":\"turn-item:message:mcp%3A90216e93-856f-475d-95b9-14417c1271a7\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"messageId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"createdBy\":\"agent\",\"creationSource\":\"mcp\",\"type\":\"user_message\",\"status\":\"completed\",\"title\":null,\"text\":\"Reply with exactly: ```petals {\\\"status\\\":\\\"done\\\",\\\"summary\\\":\\\"ok\\\"} ```\",\"textTruncated\":false,\"nextTextOffset\":null,\"updatedAt\":\"2026-10-30T16:15:11.277Z\"},{\"position\":2,\"visibility\":\"local\",\"sourceThreadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"itemId\":\"turn-item:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"messageId\":\"message:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27\",\"createdBy\":\"agent\",\"creationSource\":\"provider\",\"type\":\"assistant_message\",\"status\":\"completed\",\"title\":null,\"text\":\"```petals {\\\"status\\\":\\\"done\\\",\\\"summary\\\":\\\"ok\\\"} ```\",\"textTruncated\":false,\"nextTextOffset\":null,\"updatedAt\":\"2026-10-30T16:15:18.678Z\"}],\"nextPosition\":2,\"hasMore\":false}"
        }
      ],
      "structuredContent": {
        "thread": {
          "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
          "projectId": "d7e6167a-4130-44f6-8db4-163757a91cad",
          "title": "Petals capability probe 1793376911238",
          "link": "[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)",
          "createdBy": "agent",
          "creationSource": "mcp",
          "status": "completed",
          "latestRunId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
          "activeRunId": null,
          "providerInstanceId": "codex",
          "model": "gpt-6.1-sol",
          "runtimeMode": "approval-required",
          "interactionMode": "default",
          "linkedPullRequest": null,
          "pullRequests": [],
          "titleRegeneration": null,
          "branch": "feat/petals-probe-1793376911238",
          "worktreePath": "/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376911238",
          "parentThreadId": null,
          "relationshipToParent": null,
          "runCount": 1,
          "itemCount": 4,
          "pendingRequestCount": 0,
          "archived": false,
          "settled": false,
          "settledAt": null,
          "snoozed": false,
          "snoozedUntil": null,
          "createdAt": "2026-10-30T16:15:11.270Z",
          "updatedAt": "2026-10-30T16:15:18.708Z"
        },
        "recentRuns": [
          {
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "ordinal": 1,
            "status": "completed",
            "providerInstanceId": "codex",
            "model": "gpt-6.1-sol",
            "requestedAt": "2026-10-30T16:15:11.277Z",
            "startedAt": "2026-10-30T16:15:11.969Z",
            "completedAt": "2026-10-30T16:15:18.708Z"
          }
        ],
        "items": [
          {
            "position": 0,
            "visibility": "local",
            "sourceThreadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "itemId": "turn-item:message:mcp%3A90216e93-856f-475d-95b9-14417c1271a7",
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "messageId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "createdBy": "agent",
            "creationSource": "mcp",
            "type": "user_message",
            "status": "completed",
            "title": null,
            "text": "Reply with exactly: ```petals {\"status\":\"done\",\"summary\":\"ok\"} ```",
            "textTruncated": false,
            "nextTextOffset": null,
            "updatedAt": "2026-10-30T16:15:11.277Z"
          },
          {
            "position": 2,
            "visibility": "local",
            "sourceThreadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "itemId": "turn-item:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27",
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "messageId": "message:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27",
            "createdBy": "agent",
            "creationSource": "provider",
            "type": "assistant_message",
            "status": "completed",
            "title": null,
            "text": "```petals {\"status\":\"done\",\"summary\":\"ok\"} ```",
            "textTruncated": false,
            "nextTextOffset": null,
            "updatedAt": "2026-10-30T16:15:18.678Z"
          }
        ],
        "nextPosition": 2,
        "hasMore": false
      },
      "isError": false
    }
  },
  "observed": {
    "reply": "```petals {\"status\":\"done\",\"summary\":\"ok\"} ```",
    "worktreePath": "/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376911238",
    "branch": "feat/petals-probe-1793376911238",
    "runtimeMode": "approval-required"
  }
}
```

### 2. t3_worktree_status

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_worktree_status",
      "arguments": {}
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 8,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"_tag\":\"OrchestratorMcpFailure\",\"code\":\"thread_credential_required\",\"message\":\"This tool acts as the calling T3 thread, so it needs an agent running inside T3 Code. This MCP client signed in from outside a thread.\"}"
        }
      ],
      "isError": true
    }
  }
}
```

### 3. t3_thread_list

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_list",
      "arguments": {
        "projectId": "d7e6167a-4130-44f6-8db4-163757a91cad",
        "includeSubagents": true,
        "limit": 100
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 9,
    "result": {
      "structuredContent": {
        "projectId": "d7e6167a-4130-44f6-8db4-163757a91cad",
        "currentThreadId": null,
        "threads": [
          {
            "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "title": "Petals capability probe 1793376911238",
            "link": "[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)",
            "createdBy": "agent",
            "creationSource": "mcp",
            "status": "completed",
            "latestRunId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "providerInstanceId": "codex",
            "model": "gpt-6.1-sol",
            "runtimeMode": "approval-required",
            "interactionMode": "default",
            "linkedPullRequest": null,
            "pullRequests": [],
            "settled": false,
            "settledAt": null,
            "snoozed": false,
            "snoozedUntil": null,
            "parentThreadId": null,
            "relationshipToParent": null,
            "itemCount": 4,
            "createdAt": "2026-10-30T16:15:11.270Z",
            "updatedAt": "2026-10-30T16:15:18.708Z"
          }
        ],
        "nextCursor": null,
        "total": 11
      },
      "isError": false
    }
  },
  "observed": [
    {
      "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
      "title": "Petals capability probe 1793376911238",
      "link": "[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)",
      "createdBy": "agent",
      "creationSource": "mcp",
      "status": "completed",
      "latestRunId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
      "providerInstanceId": "codex",
      "model": "gpt-6.1-sol",
      "runtimeMode": "approval-required",
      "interactionMode": "default",
      "linkedPullRequest": null,
      "pullRequests": [],
      "settled": false,
      "settledAt": null,
      "snoozed": false,
      "snoozedUntil": null,
      "parentThreadId": null,
      "relationshipToParent": null,
      "itemCount": 4,
      "createdAt": "2026-10-30T16:15:11.270Z",
      "updatedAt": "2026-10-30T16:15:18.708Z"
    }
  ],
  "note": "includeSubagents:true was accepted. The live response had 1 retained row(s); the probe row has parentThreadId=null, and no child of this probe was returned. This proves parameter acceptance, not a non-null child link. Source contract/filter: packages/contracts/src/orchestratorMcp.ts and apps/server/src/orchestration-v2/ThreadManagementService.ts:782."
}
```

### 5. t3_thread_send edit probe

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_send",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "message": "Create a file named .petals-capability-write-check containing exactly 'probe', then delete that file. Do not change any other files. Reply with exactly: write-check-complete",
        "mode": "auto"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 10,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"link\":\"[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)\",\"messageId\":\"message:mcp:client%3A468834eb-720c-49f9-b4d5-434e90f6dba2:thread-send:013cc5ba-0ba9-4441-8d51-f7b17609d1ee\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"status\":\"starting\",\"delivery\":\"started\"}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "link": "[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)",
        "messageId": "message:mcp:client%3A468834eb-720c-49f9-b4d5-434e90f6dba2:thread-send:013cc5ba-0ba9-4441-8d51-f7b17609d1ee",
        "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
        "status": "starting",
        "delivery": "started"
      },
      "isError": false
    }
  }
}
```

### 5. t3_thread_wait edit probe

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_wait",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
        "timeoutMs": 30000
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 11,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"status\":\"running\",\"timedOut\":true}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
        "status": "running",
        "timedOut": true
      },
      "isError": false
    }
  }
}
```

### 5. t3_pending_request

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_pending_request",
      "arguments": {
        "action": "list",
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 12,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"requestIds\":[]}"
        }
      ],
      "structuredContent": {
        "requestIds": []
      },
      "isError": false
    }
  }
}
```

### 5. t3_thread_read edit probe

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_read",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "view": "messages",
        "limit": 20,
        "runLimit": 2,
        "maxCharsPerItem": 4000
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 13,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"thread\":{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"projectId\":\"d7e6167a-4130-44f6-8db4-163757a91cad\",\"title\":\"Petals capability probe 1793376911238\",\"link\":\"[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)\",\"createdBy\":\"agent\",\"creationSource\":\"mcp\",\"status\":\"running\",\"latestRunId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"activeRunId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"providerInstanceId\":\"codex\",\"model\":\"gpt-6.1-sol\",\"runtimeMode\":\"approval-required\",\"interactionMode\":\"default\",\"linkedPullRequest\":null,\"pullRequests\":[],\"titleRegeneration\":null,\"branch\":\"feat/petals-probe-1793376911238\",\"worktreePath\":\"/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376911238\",\"parentThreadId\":null,\"relationshipToParent\":null,\"runCount\":2,\"itemCount\":8,\"pendingRequestCount\":1,\"archived\":false,\"settled\":false,\"settledAt\":null,\"snoozed\":false,\"snoozedUntil\":null,\"createdAt\":\"2026-10-30T16:15:11.270Z\",\"updatedAt\":\"2026-10-30T16:15:24.162Z\"},\"recentRuns\":[{\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"ordinal\":2,\"status\":\"running\",\"providerInstanceId\":\"codex\",\"model\":\"gpt-6.1-sol\",\"requestedAt\":\"2026-10-30T16:15:18.871Z\",\"startedAt\":\"2026-10-30T16:15:18.919Z\",\"completedAt\":null},{\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"ordinal\":1,\"status\":\"completed\",\"providerInstanceId\":\"codex\",\"model\":\"gpt-6.1-sol\",\"requestedAt\":\"2026-10-30T16:15:11.277Z\",\"startedAt\":\"2026-10-30T16:15:11.969Z\",\"completedAt\":\"2026-10-30T16:15:18.708Z\"}],\"items\":[{\"position\":0,\"visibility\":\"local\",\"sourceThreadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"itemId\":\"turn-item:message:mcp%3A90216e93-856f-475d-95b9-14417c1271a7\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"messageId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"createdBy\":\"agent\",\"creationSource\":\"mcp\",\"type\":\"user_message\",\"status\":\"completed\",\"title\":null,\"text\":\"Reply with exactly: ```petals {\\\"status\\\":\\\"done\\\",\\\"summary\\\":\\\"ok\\\"} ```\",\"textTruncated\":false,\"nextTextOffset\":null,\"updatedAt\":\"2026-10-30T16:15:11.277Z\"},{\"position\":2,\"visibility\":\"local\",\"sourceThreadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"itemId\":\"turn-item:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1\",\"messageId\":\"message:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27\",\"createdBy\":\"agent\",\"creationSource\":\"provider\",\"type\":\"assistant_message\",\"status\":\"completed\",\"title\":null,\"text\":\"```petals {\\\"status\\\":\\\"done\\\",\\\"summary\\\":\\\"ok\\\"} ```\",\"textTruncated\":false,\"nextTextOffset\":null,\"updatedAt\":\"2026-10-30T16:15:18.678Z\"},{\"position\":4,\"visibility\":\"local\",\"sourceThreadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"itemId\":\"turn-item:message:message%3Amcp%3Aclient%253A468834eb-720c-49f9-b4d5-434e90f6dba2%3Athread-send%3A013cc5ba-0ba9-4441-8d51-f7b17609d1ee\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"messageId\":\"message:mcp:client%3A468834eb-720c-49f9-b4d5-434e90f6dba2:thread-send:013cc5ba-0ba9-4441-8d51-f7b17609d1ee\",\"createdBy\":\"agent\",\"creationSource\":\"mcp\",\"type\":\"user_message\",\"status\":\"completed\",\"title\":null,\"text\":\"Create a file named .petals-capability-write-check containing exactly 'probe', then delete that file. Do not change any other files. Reply with exactly: write-check-complete\",\"textTruncated\":false,\"nextTextOffset\":null,\"updatedAt\":\"2026-10-30T16:15:18.871Z\"},{\"position\":5,\"visibility\":\"local\",\"sourceThreadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"itemId\":\"turn-item:provider:codex:native-item:msg_0e3f42042066e164016ae4c29a736481938f1aae071dd597b9\",\"runId\":\"run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2\",\"messageId\":\"message:provider:codex:native-item:msg_0e3f42042066e164016ae4c29a736481938f1aae071dd597b9\",\"createdBy\":\"agent\",\"creationSource\":\"provider\",\"type\":\"assistant_message\",\"status\":\"completed\",\"title\":null,\"text\":\"I’ll create the probe file, then delete it.\\n\",\"textTruncated\":false,\"nextTextOffset\":null,\"updatedAt\":\"2026-10-30T16:15:22.862Z\"}],\"nextPosition\":5,\"hasMore\":false}"
        }
      ],
      "structuredContent": {
        "thread": {
          "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
          "projectId": "d7e6167a-4130-44f6-8db4-163757a91cad",
          "title": "Petals capability probe 1793376911238",
          "link": "[Petals capability probe 1793376911238](t3-thread://v1/mcp:90216e93-856f-475d-95b9-14417c1271a7)",
          "createdBy": "agent",
          "creationSource": "mcp",
          "status": "running",
          "latestRunId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
          "activeRunId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
          "providerInstanceId": "codex",
          "model": "gpt-6.1-sol",
          "runtimeMode": "approval-required",
          "interactionMode": "default",
          "linkedPullRequest": null,
          "pullRequests": [],
          "titleRegeneration": null,
          "branch": "feat/petals-probe-1793376911238",
          "worktreePath": "/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376911238",
          "parentThreadId": null,
          "relationshipToParent": null,
          "runCount": 2,
          "itemCount": 8,
          "pendingRequestCount": 1,
          "archived": false,
          "settled": false,
          "settledAt": null,
          "snoozed": false,
          "snoozedUntil": null,
          "createdAt": "2026-10-30T16:15:11.270Z",
          "updatedAt": "2026-10-30T16:15:24.162Z"
        },
        "recentRuns": [
          {
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
            "ordinal": 2,
            "status": "running",
            "providerInstanceId": "codex",
            "model": "gpt-6.1-sol",
            "requestedAt": "2026-10-30T16:15:18.871Z",
            "startedAt": "2026-10-30T16:15:18.919Z",
            "completedAt": null
          },
          {
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "ordinal": 1,
            "status": "completed",
            "providerInstanceId": "codex",
            "model": "gpt-6.1-sol",
            "requestedAt": "2026-10-30T16:15:11.277Z",
            "startedAt": "2026-10-30T16:15:11.969Z",
            "completedAt": "2026-10-30T16:15:18.708Z"
          }
        ],
        "items": [
          {
            "position": 0,
            "visibility": "local",
            "sourceThreadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "itemId": "turn-item:message:mcp%3A90216e93-856f-475d-95b9-14417c1271a7",
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "messageId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "createdBy": "agent",
            "creationSource": "mcp",
            "type": "user_message",
            "status": "completed",
            "title": null,
            "text": "Reply with exactly: ```petals {\"status\":\"done\",\"summary\":\"ok\"} ```",
            "textTruncated": false,
            "nextTextOffset": null,
            "updatedAt": "2026-10-30T16:15:11.277Z"
          },
          {
            "position": 2,
            "visibility": "local",
            "sourceThreadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "itemId": "turn-item:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27",
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
            "messageId": "message:provider:codex:native-item:msg_0e3f42042066e164016ae4c2954ec48193a6d3b2dfd0bb3b27",
            "createdBy": "agent",
            "creationSource": "provider",
            "type": "assistant_message",
            "status": "completed",
            "title": null,
            "text": "```petals {\"status\":\"done\",\"summary\":\"ok\"} ```",
            "textTruncated": false,
            "nextTextOffset": null,
            "updatedAt": "2026-10-30T16:15:18.678Z"
          },
          {
            "position": 4,
            "visibility": "local",
            "sourceThreadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "itemId": "turn-item:message:message%3Amcp%3Aclient%253A468834eb-720c-49f9-b4d5-434e90f6dba2%3Athread-send%3A013cc5ba-0ba9-4441-8d51-f7b17609d1ee",
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
            "messageId": "message:mcp:client%3A468834eb-720c-49f9-b4d5-434e90f6dba2:thread-send:013cc5ba-0ba9-4441-8d51-f7b17609d1ee",
            "createdBy": "agent",
            "creationSource": "mcp",
            "type": "user_message",
            "status": "completed",
            "title": null,
            "text": "Create a file named .petals-capability-write-check containing exactly 'probe', then delete that file. Do not change any other files. Reply with exactly: write-check-complete",
            "textTruncated": false,
            "nextTextOffset": null,
            "updatedAt": "2026-10-30T16:15:18.871Z"
          },
          {
            "position": 5,
            "visibility": "local",
            "sourceThreadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
            "itemId": "turn-item:provider:codex:native-item:msg_0e3f42042066e164016ae4c29a736481938f1aae071dd597b9",
            "runId": "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
            "messageId": "message:provider:codex:native-item:msg_0e3f42042066e164016ae4c29a736481938f1aae071dd597b9",
            "createdBy": "agent",
            "creationSource": "provider",
            "type": "assistant_message",
            "status": "completed",
            "title": null,
            "text": "I’ll create the probe file, then delete it.\n",
            "textTruncated": false,
            "nextTextOffset": null,
            "updatedAt": "2026-10-30T16:15:22.862Z"
          }
        ],
        "nextPosition": 5,
        "hasMore": false
      },
      "isError": false
    }
  },
  "observed": {
    "status": "running",
    "pendingRequestCount": 1,
    "lastAssistantMessage": "I’ll create the probe file, then delete it.\n"
  }
}
```

### 5. edit outcome

```json
{
  "request": {
    "message": "Create a file named .petals-capability-write-check containing exactly 'probe', then delete that file. Do not change any other files. Reply with exactly: write-check-complete"
  },
  "response": {
    "status": "running",
    "timedOut": true,
    "pendingRequestIds": [],
    "outcome": "BLOCKER: edit request remained pending under approval-required mode (thread.pendingRequestCount=1); t3_pending_request lists user-input questions only and returned no IDs for this permission approval."
  }
}
```

### 4. t3_thread_configure read

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_configure",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 14,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"modelSelection\":{\"instanceId\":\"codex\",\"model\":\"gpt-6.1-sol\"},\"runtimeMode\":\"approval-required\",\"interactionMode\":\"default\"}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-sol"
        },
        "runtimeMode": "approval-required",
        "interactionMode": "default"
      },
      "isError": false
    }
  }
}
```

### 4. t3_thread_configure change

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_configure",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-terra"
        }
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 15,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"sequence\":337896}"
        }
      ],
      "structuredContent": {
        "sequence": 337896
      },
      "isError": false
    }
  }
}
```

### 4. t3_thread_configure verify change

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_configure",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 16,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"modelSelection\":{\"instanceId\":\"codex\",\"model\":\"gpt-6.1-terra\"},\"runtimeMode\":\"approval-required\",\"interactionMode\":\"default\"}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-terra"
        },
        "runtimeMode": "approval-required",
        "interactionMode": "default"
      },
      "isError": false
    }
  }
}
```

### 4. t3_thread_configure restore

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_configure",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-sol"
        }
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 17,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"sequence\":337898}"
        }
      ],
      "structuredContent": {
        "sequence": 337898
      },
      "isError": false
    }
  }
}
```

### 4. t3_thread_configure verify restore

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_configure",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 18,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"modelSelection\":{\"instanceId\":\"codex\",\"model\":\"gpt-6.1-sol\"},\"runtimeMode\":\"approval-required\",\"interactionMode\":\"default\"}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "modelSelection": {
          "instanceId": "codex",
          "model": "gpt-6.1-sol"
        },
        "runtimeMode": "approval-required",
        "interactionMode": "default"
      },
      "isError": false
    }
  }
}
```

### 5. access and runtime ceiling

```json
{
  "request": "t3 auth session issue --subject mcp-client --token-only --ttl 1h (no access flag; bearer omitted); t3_thread_launch with no runtimeMode override",
  "response": {
    "subject": "mcp-client",
    "defaultAccess": "operate (the issued standard client scopes include orchestration:operate)",
    "runtimeModeCeiling": "approval-required (server default when no explicit ceiling is in the session)",
    "probeThreadRuntimeMode": "approval-required",
    "observed": "BLOCKER: edit request remained pending under approval-required mode (thread.pendingRequestCount=1); t3_pending_request lists user-input questions only and returned no IDs for this permission approval.",
    "source": "live t3_thread_configure response plus local T3 server default: EnvironmentAuth.authenticateMcpClient uses runtimeModeCeiling ?? \"approval-required\" for operate-scoped mcp-client sessions."
  }
}
```

### cleanup interrupt

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_interrupt",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "reason": "Petals capability probe cleanup"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 19,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"threadId\":\"mcp:90216e93-856f-475d-95b9-14417c1271a7\",\"runId\":null,\"status\":\"no_active_run\"}"
        }
      ],
      "structuredContent": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "runId": null,
        "status": "no_active_run"
      },
      "isError": false
    }
  }
}
```

### cleanup archive

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_organize",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "action": "archive"
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 20,
    "result": {
      "content": [
        {
          "type": "text",
          "text": "{\"sequence\":337907}"
        }
      ],
      "structuredContent": {
        "sequence": 337907
      },
      "isError": false
    }
  }
}
```

### cleanup verification

```json
{
  "request": {
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "t3_thread_read",
      "arguments": {
        "threadId": "mcp:90216e93-856f-475d-95b9-14417c1271a7",
        "view": "messages",
        "limit": 1,
        "runLimit": 1,
        "maxCharsPerItem": 1000
      }
    }
  },
  "response": {
    "jsonrpc": "2.0",
    "id": 21,
    "result": {
      "structuredContent": {
        "status": "interrupted",
        "archived": true,
        "pendingRequestCount": 1
      }
    }
  }
}
```

## Retained probe artifacts

T3 archive retains worktrees and branches. No supported CLI or MCP worktree-delete operation is available, so probe-created artifacts are left intact instead of removing them through raw git/filesystem commands.

- `feat/petals-probe-1793375689146` — `/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793375689146`; completed, archived.
- `feat/petals-probe-1793375815244` — `/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793375815244`; interrupted, archived, one permission request pending.
- `feat/petals-probe-1793375991572` — `/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793375991572`; retained in the read-only git worktree inventory; thread status not checked in this pass.
- `feat/petals-probe-1793376125756` — `/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376125756`; interrupted, archived, one permission request pending.
- `feat/petals-probe-1793376911238` — `/Users/jaybuens/.t3/worktrees/petals/feat-petals-probe-1793376911238`; final thread status `interrupted`, archived `true`.

## Adapter notes

- Implement supported MCP OAuth/PKCE and require explicit T3 Full access approval for unattended edits and the complete launch/send/configure/restore/interrupt cycle; keep its bearer only in memory. The fixed auth-session command is insufficient.
- Initialize Streamable HTTP at `POST http://127.0.0.1:3773/mcp` with `initialize`, protocol `2025-06-18`, then send `notifications/initialized`; reuse `Mcp-Session-Id` when supplied.
- The live petals project has no default model: choose `modelSelection: { instanceId, model }` from `orchestrator_capabilities` when launching.
- Read `thread.worktreePath` and `thread.branch` from `t3_thread_read`. Outside `t3_worktree_status` requires a T3 thread credential and fails for an MCP client.
- Model changes return a dispatch acknowledgement with a sequence; call `t3_thread_configure({threadId})` to verify the change or restore.
