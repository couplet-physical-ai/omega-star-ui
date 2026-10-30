// argv → command, flags, positionals. Flags in VALUE_FLAGS take a value (`--server URL` or `--server=URL`).

export const VALUE_FLAGS = new Set(["server", "flight", "port", "host-shared", "root", "note", "out"]);

export interface Args {
  cmd: string;
  flags: Record<string, string | true>;
  rest: string[];
}

export function parseArgs(argv: readonly string[]): Args {
  const [cmd = "help", ...tail] = argv;
  const flags: Record<string, string | true> = {};
  const rest: string[] = [];
  for (let i = 0; i < tail.length; i++) {
    const a = tail[i];
    if (!a.startsWith("--")) {
      rest.push(a);
      continue;
    }
    const [name, inline] = a.slice(2).split(/=(.*)/s, 2);
    if (inline !== undefined) flags[name] = inline;
    else if (VALUE_FLAGS.has(name)) flags[name] = tail[++i] ?? "";
    else flags[name] = true;
  }
  return { cmd, flags, rest };
}

export const flag = (a: Args, name: string): string | undefined => (typeof a.flags[name] === "string" ? (a.flags[name] as string) : undefined);
