// Which TCP ports the programs under a shell listen on.
//   ps    `ps -axo pid=,ppid=`: every process and its parent
//   lsof  `lsof -nP -iTCP -sTCP:LISTEN -Fpn`: a "p<pid>" line, then an "n<address>:<port>" line per socket
//   roots the shells' pids
// Gives { root: [port, ...] }, lowest first, each port once.
export function listening(ps, lsof, roots) {
  const kids = new Map();
  for (const line of ps.split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!pid || Number.isNaN(parent)) continue;
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(pid);
  }
  const ports = new Map();
  let pid = 0;
  for (const line of lsof.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    const port = line[0] === "n" ? Number(line.slice(line.lastIndexOf(":") + 1)) : NaN;
    if (Number.isNaN(port)) continue;
    if (!ports.has(pid)) ports.set(pid, new Set());
    ports.get(pid).add(port);
  }
  const out = {};
  for (const root of roots) {
    const found = new Set();
    const queue = [root];
    for (let at = 0; at < queue.length; at++) {
      for (const port of ports.get(queue[at]) ?? []) found.add(port);
      queue.push(...(kids.get(queue[at]) ?? []));
    }
    out[root] = [...found].sort((a, b) => a - b);
  }
  return out;
}
