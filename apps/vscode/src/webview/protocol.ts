import { CheckpointId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export type PresentationMode = "sidebar" | "settings" | "panel";

const SocketId = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000 }));
const PositivePosition = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000_000 }));
const RpcId = Schema.Union([Schema.Finite, Schema.String.check(Schema.isMaxLength(64))]);

export const PanelMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready") }),
  Schema.Struct({ type: Schema.Literal("sidebarFocus"), focused: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("open"), id: SocketId }),
  Schema.Struct({ type: Schema.Literal("close"), id: SocketId }),
  Schema.Struct({
    type: Schema.Literal("frame"),
    id: SocketId,
    data: Schema.String.check(Schema.isMaxLength(24 * 1024 * 1024)),
  }),
  Schema.Struct({
    type: Schema.Literal("selected"),
    environmentId: EnvironmentId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("externalLink"),
    url: Schema.String.check(Schema.isMaxLength(4096)),
  }),
  Schema.Struct({
    type: Schema.Literal("openFile"),
    path: Schema.String.check(Schema.isMaxLength(4096)),
    threadId: Schema.optionalKey(ThreadId),
    line: Schema.optionalKey(PositivePosition),
    column: Schema.optionalKey(PositivePosition),
  }),
  Schema.Struct({
    type: Schema.Literal("openDiff"),
    threadId: ThreadId,
    checkpointId: CheckpointId,
    path: Schema.String.check(Schema.isMaxLength(4096)),
    mode: Schema.optionalKey(Schema.Literals(["checkpoint-change", "checkpoint-to-working-tree"])),
  }),
  Schema.Struct({
    type: Schema.Literal("openTerminal"),
    threadId: ThreadId,
    terminalId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  }),
  Schema.Struct({
    type: Schema.Literal("openSettings"),
    section: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  }),
  Schema.Struct({
    type: Schema.Literal("openUsage"),
  }),
  Schema.Struct({
    type: Schema.Literal("openFolder"),
  }),
  Schema.Struct({
    type: Schema.Literal("openSplit"),
    environmentId: EnvironmentId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    type: Schema.Literal("copyText"),
    text: Schema.String.check(Schema.isMaxLength(64 * 1024)),
  }),
  Schema.Struct({
    type: Schema.Literal("assetHttpRequest"),
    requestId: Schema.String.check(Schema.isMaxLength(64)),
    method: Schema.Literals(["GET", "HEAD", "POST"]),
    path: Schema.String.check(Schema.isMaxLength(2048)),
    contentType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
    bodyBase64: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20 * 1024 * 1024))),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationGetState"),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationSetMode"),
    mode: Schema.Literals(["single", "orchestrator"]),
    policy: Schema.optionalKey(
      Schema.Literals(["quality_first", "balanced", "quota_saver", "manual"]),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationSetActiveThread"),
    threadId: Schema.NullOr(Schema.String.check(Schema.isMaxLength(128))),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationCreatePlan"),
    task: Schema.String.check(Schema.isMaxLength(16 * 1024)),
    threadId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
    projectId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
    policy: Schema.optionalKey(
      Schema.Literals(["quality_first", "balanced", "quota_saver", "manual"]),
    ),
    permissionPolicy: Schema.optionalKey(Schema.Literals(["read", "write"])),
    verificationCommand: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512))),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationApproveAndRun"),
    workflowId: Schema.String.check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationPause"),
    workflowId: Schema.String.check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationResume"),
    workflowId: Schema.String.check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationCancel"),
    workflowId: Schema.String.check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationUpdatePlan"),
    workflowId: Schema.String.check(Schema.isMaxLength(128)),
    patch: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal("orchestrationUpdatePreferences"),
    preferences: Schema.Unknown,
  }),
]);
export type PanelMessage = typeof PanelMessage.Type;
export const decodePanelMessage = Schema.decodeUnknownOption(PanelMessage);

export const decodeRpcFrame = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.TaggedStruct("Request", {
      id: RpcId,
      tag: Schema.String.check(Schema.isMaxLength(128)),
      payload: Schema.Unknown,
    }),
    Schema.TaggedStruct("Ack", { requestId: RpcId }),
    Schema.TaggedStruct("Interrupt", { requestId: RpcId }),
    Schema.TaggedStruct("Ping", {}),
  ]),
);

export function externalHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}
