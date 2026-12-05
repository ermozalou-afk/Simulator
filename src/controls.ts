export type KeyboardLayout = 'azerty' | 'qwerty';

export const bindings = {
  azerty: { forward: 'z', left: 'q', rudderLeft: 'a', rounds: 'w' },
  qwerty: { forward: 'w', left: 'a', rudderLeft: 'q', rounds: 'z' },
} as const;

export function readPreference<T extends string>(name: string, values: readonly T[], fallback: T): T {
  try {
    const saved = localStorage.getItem('alder-basin.' + name);
    return values.find(value => value === saved) ?? fallback;
  } catch {
    return fallback;
  }
}

export function savePreference(name: string, value: string) {
  try {
    localStorage.setItem('alder-basin.' + name, value);
  } catch {
    // The active setting also works with storage disabled.
  }
}

export function lerpAngle(previous: number, current: number, alpha: number) {
  const change = current - previous;
  return previous + Math.atan2(Math.sin(change), Math.cos(change)) * alpha;
}
