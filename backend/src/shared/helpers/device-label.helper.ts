interface UserAgentMatcher {
  readonly label: string;
  readonly pattern: RegExp;
}

const BROWSER_MATCHERS: readonly UserAgentMatcher[] = [
  { label: 'Edge', pattern: /edg(?:e|a|ios)?\//i },
  { label: 'Opera', pattern: /opr\/|opera/i },
  { label: 'Brave', pattern: /brave/i },
  { label: 'Firefox', pattern: /firefox|fxios/i },
  { label: 'Chrome', pattern: /chrome|crios/i },
  { label: 'Safari', pattern: /safari/i },
  { label: 'curl', pattern: /curl\//i },
  { label: 'Postman', pattern: /postmanruntime/i },
];

const OS_MATCHERS: readonly UserAgentMatcher[] = [
  { label: 'iPhone', pattern: /iphone/i },
  { label: 'iPad', pattern: /ipad/i },
  { label: 'Android', pattern: /android/i },
  { label: 'Windows', pattern: /windows nt/i },
  { label: 'macOS', pattern: /mac os x|macintosh/i },
  { label: 'Linux', pattern: /linux/i },
];

const MAX_DEVICE_LABEL_LENGTH = 120;

export function parseDeviceLabelFromUserAgent(
  rawUserAgent: string | string[] | undefined,
): string | null {
  const userAgentText = Array.isArray(rawUserAgent)
    ? rawUserAgent[0]
    : rawUserAgent;
  const trimmed = userAgentText?.trim();
  if (!trimmed) {
    return null;
  }

  const matchedBrowser = BROWSER_MATCHERS.find((entry) =>
    entry.pattern.test(trimmed),
  )?.label;
  const matchedOs = OS_MATCHERS.find((entry) =>
    entry.pattern.test(trimmed),
  )?.label;

  if (matchedBrowser && matchedOs) {
    return `${matchedBrowser} en ${matchedOs}`.slice(0, MAX_DEVICE_LABEL_LENGTH);
  }
  if (matchedBrowser) {
    return matchedBrowser.slice(0, MAX_DEVICE_LABEL_LENGTH);
  }
  if (matchedOs) {
    return `Navegador en ${matchedOs}`.slice(0, MAX_DEVICE_LABEL_LENGTH);
  }
  return 'Cliente externo';
}
