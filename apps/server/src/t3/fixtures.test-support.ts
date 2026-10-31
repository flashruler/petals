export const projectPage = {
  projects: [
    {
      id: "d7e6167a-4130-44f6-8db4-163757a91cad",
      title: "petals",
      workspaceRoot: "/work/petals",
      defaultModelSelection: null,
    },
  ],
  nextCursor: null,
};

export const launchReceipt = {
  threadId: "mcp:90216e93-856f-475d-95b9-14417c1271a7",
  runId: "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:1",
  status: "preparing",
};

export const sendReceipt = {
  threadId: launchReceipt.threadId,
  messageId: "message:mcp:client%3Athread-send:test",
  runId: "run:thread:mcp%3A90216e93-856f-475d-95b9-14417c1271a7:ordinal:2",
  status: "starting",
  delivery: "started",
};

export const completedThreadRead = {
  thread: {
    threadId: launchReceipt.threadId,
    projectId: projectPage.projects[0]!.id,
    title: "Petals test thread",
    branch: "feat/petals-1",
    worktreePath: "/worktrees/petals-1",
    pendingRequestCount: 0,
    activeRunId: null,
    status: "completed",
  },
  recentRuns: [
    { runId: sendReceipt.runId, status: "completed" },
    { runId: launchReceipt.runId, status: "completed" },
  ],
  items: [
    {
      position: 0,
      runId: launchReceipt.runId,
      messageId: "mcp:launch-message",
      itemId: "turn-item:message:mcp:launch-message",
      type: "user_message",
      text: "Launch prompt",
      textTruncated: false,
      nextTextOffset: null,
    },
    {
      position: 2,
      runId: launchReceipt.runId,
      messageId: "message:provider:launch-reply",
      itemId: "turn-item:provider:launch-reply",
      type: "assistant_message",
      text: '```petals {"status":"done","summary":"ok"} ```',
      textTruncated: false,
      nextTextOffset: null,
    },
    {
      position: 4,
      runId: sendReceipt.runId,
      messageId: sendReceipt.messageId,
      itemId: "turn-item:message:send-message",
      type: "user_message",
      text: "Continue",
      textTruncated: false,
      nextTextOffset: null,
    },
    {
      position: 5,
      runId: sendReceipt.runId,
      messageId: "message:provider:send-reply",
      itemId: "turn-item:provider:send-reply",
      type: "assistant_message",
      text: "Latest reply for run two",
      textTruncated: false,
      nextTextOffset: null,
    },
  ],
  nextPosition: 5,
  hasMore: false,
};
