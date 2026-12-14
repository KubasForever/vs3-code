import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

const ROOT_HTML_FILENAME = /^[\w-]+\.html?$/iu;
const MAX_HTML_BYTES = 1024 * 1024;
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const NON_RENDERED = new Set(["head", "script", "style", "template", "textarea"]);

interface HtmlArtifact {
  readonly filename: string;
  readonly heading: string;
}

type ArtifactSnapshot = {
  readonly rootDevice: number;
  readonly rootInode: number;
  readonly file:
    | { readonly state: "missing" | "unavailable" }
    | { readonly state: "read"; readonly hash: string; readonly hasHeading: boolean };
};

function normalizeText(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

export function resolveHtmlArtifact(task: string): HtmlArtifact | null {
  const match =
    /^(?:please\s+)?(?:create|write|update|modify|edit)\s+(?:an?\s+|the\s+)?`?([\w-]+\.html?)`?(?:\s+file)?\s+(?:containing|with)\s+(?:an?\s+|the\s+)?heading\s+(?:saying|reading|that says)\s+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\r\n"';!?]+?))\s*\.?$/iu.exec(
      task.trim(),
    );
  if (!match?.[1]) return null;
  const heading = normalizeText(match[2] ?? match[3] ?? match[4] ?? "");
  return heading ? { filename: match[1], heading } : null;
}

function headingMatches(html: string, expected: string): boolean {
  const headings: DefaultTreeAdapterTypes.Element[] = [];
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [...parse(html).childNodes];
  while (nodes.length > 0) {
    const node = nodes.pop()!;
    if (!("tagName" in node) || NON_RENDERED.has(node.tagName)) continue;
    if (node.attrs.some((attr) => attr.name === "hidden")) continue;
    if (HEADINGS.has(node.tagName)) headings.push(node);
    nodes.push(...node.childNodes);
  }
  return headings.some((heading) => {
    let text = "";
    const children = [...heading.childNodes].reverse();
    while (children.length > 0) {
      const node = children.pop()!;
      if ("value" in node) text += node.value;
      if (
        "tagName" in node &&
        !NON_RENDERED.has(node.tagName) &&
        !node.attrs.some((attr) => attr.name === "hidden")
      ) {
        if (node.tagName === "br") text += " ";
        for (let index = node.childNodes.length - 1; index >= 0; index--) {
          children.push(node.childNodes[index]!);
        }
      }
    }
    return normalizeText(text) === expected;
  });
}

export function captureHtmlArtifact(
  root: string,
  target: HtmlArtifact,
  expectedRoot?: Pick<ArtifactSnapshot, "rootDevice" | "rootInode">,
): ArtifactSnapshot {
  const rootStat = NodeFS.statSync(root);
  const identity = { rootDevice: rootStat.dev, rootInode: rootStat.ino };
  if (
    !rootStat.isDirectory() ||
    !NodeFS.constants.O_NOFOLLOW ||
    !ROOT_HTML_FILENAME.test(target.filename) ||
    (expectedRoot &&
      (expectedRoot.rootDevice !== rootStat.dev || expectedRoot.rootInode !== rootStat.ino))
  ) {
    return { ...identity, file: { state: "unavailable" } };
  }
  let descriptor: number | undefined;
  try {
    descriptor = NodeFS.openSync(
      NodePath.join(root, target.filename),
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
    );
    const stat = NodeFS.fstatSync(descriptor);
    const currentRoot = NodeFS.statSync(root);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > MAX_HTML_BYTES ||
      currentRoot.dev !== rootStat.dev ||
      currentRoot.ino !== rootStat.ino
    ) {
      return { ...identity, file: { state: "unavailable" } };
    }
    const content = Buffer.alloc(stat.size + 1);
    let read = 0;
    while (read < content.length) {
      const count = NodeFS.readSync(descriptor, content, read, content.length - read, read);
      if (count === 0) break;
      read += count;
    }
    const after = NodeFS.fstatSync(descriptor);
    if (read !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) {
      return { ...identity, file: { state: "unavailable" } };
    }
    const bytes = content.subarray(0, read);
    return {
      ...identity,
      file: {
        state: "read",
        hash: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
        hasHeading: headingMatches(bytes.toString("utf8"), target.heading),
      },
    };
  } catch (error) {
    if (
      descriptor === undefined &&
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return { ...identity, file: { state: "missing" } };
    }
    return { ...identity, file: { state: "unavailable" } };
  } finally {
    if (descriptor !== undefined) NodeFS.closeSync(descriptor);
  }
}

export function verifyHtmlArtifact(root: string, target: HtmlArtifact, before: ArtifactSnapshot) {
  const after = captureHtmlArtifact(root, target, before);
  if (
    before.rootDevice !== after.rootDevice ||
    before.rootInode !== after.rootInode ||
    before.file.state === "unavailable" ||
    after.file.state === "unavailable"
  ) {
    return { exitCode: 1, outputSummary: "Could not safely read the expected workspace artifact." };
  }
  if (after.file.state !== "read" || !after.file.hasHeading) {
    return {
      exitCode: 1,
      outputSummary: `Expected a heading with the requested text in ${target.filename}.`,
    };
  }
  const action =
    before.file.state === "missing"
      ? "Created"
      : before.file.state === "read" && before.file.hash !== after.file.hash
        ? "Modified"
        : "Already satisfied before execution";
  return { exitCode: 0, outputSummary: `${action}. Verified the heading in ${target.filename}.` };
}
