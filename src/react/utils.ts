import * as React from "react";

export function cx(
  ...values: ReadonlyArray<string | false | null | undefined>
): string | undefined {
  const joined = values.filter(Boolean).join(" ");
  return joined.length > 0 ? joined : undefined;
}

export function extractReactText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractReactText).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractReactText(node.props.children);
  }
  return "";
}
