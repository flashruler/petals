import { randomUUID } from "node:crypto";
import {
  issueSchema,
  type CreateIssueRequest,
  type Issue,
} from "@petals/contracts";

export interface IssueSource {
  create(input: CreateIssueRequest): Promise<Issue>;
}

export function createManualIssueSource(): IssueSource {
  return {
    async create(input) {
      return issueSchema.parse({
        ...input,
        source: "manual",
        id: randomUUID(),
        createdAt: new Date().toISOString(),
      });
    },
  };
}
