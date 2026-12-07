import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} aria-label="VS3" viewBox="0 0 42 16">
      <text x="0" y="13" fill="currentColor" fontSize="16" fontWeight="700">
        VS3
      </text>
    </svg>
  );
}
