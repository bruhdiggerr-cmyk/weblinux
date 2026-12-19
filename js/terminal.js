/* =====================================================================
 * 2. VIRTUAL FILESYSTEM & ISO CONFIG
 * ===================================================================== */
const nowStr = () => new Date().toISOString().slice(0, 16).replace("T", " ");

const MINT_ISO_CANDIDATES = [
  "iso/linuxmint-cinnamon.iso",
  "iso/linuxmint-22-cinnamon-64bit.iso",
  "iso/linuxmint-22.1-cinnamon-64bit.iso"
];

const VIRTUAL_ISOS = [
  { name: "linuxmint-cinnamon.iso", path: "iso/linuxmint-cinnamon.iso", size: "2.8G", kernel: "6.8.0-45-generic", isMint: true },
  { name: "ubuntu-24.04.iso", size: "5.7G", kernel: "6.8.0-45-generic" },
  { name: "archlinux-x86_64.iso", size: "1.1G", kernel: "6.12.4-arch1-1" },
  { name: "alpine-standard.iso", size: "212M", kernel: "6.6.63-lts" },
  { name: "debian-12.iso", size: "628M", kernel: "6.1.0-26-amd64" }
];

const makeDir = (owner = "user", group = "user", perms = "drwxr-xr-x") => ({
  type: "dir", owner, group, perms, mtime: nowStr(), children: {}
});
const makeFile = (content = "", owner = "user", group = "user", perms = "-rw-r--r--", fakeSize = null) => ({
  type: "file", content, owner, group, perms, mtime: nowStr(), fakeSize
});

const vfs = makeDir("root", "root");
vfs.children["home"] = makeDir("root", "root");
vfs.children["home"].children["user"] = makeDir("user", "user");
const home = vfs.children["home"].children["user"];

home.children["README.txt"] = makeFile(
  "Linux Terminal Emulator\n" +
  "Type 'help' for all commands.\n" +
  "Put your Linux Mint Cinnamon ISO in ./iso/linuxmint-cinnamon.iso\n" +
  "Type 'run iso' to launch Linux Mint Cinnamon.\n"
);

home.children["isos"] = makeDir();
VIRTUAL_ISOS.forEach(iso => {
  home.children["isos"].children[iso.name] = makeFile(`[ISO IMAGE: ${iso.name}]`, "user", "user", "-rw-r--r--", iso.size);
});

home.children[".bashrc"] = makeFile(
  "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nalias ll='ls -la'\nalias la='ls -a'\n"
);

vfs.children["etc"] = makeDir("root", "root");
vfs.children["etc"].children["hostname"] = makeFile("linux\n", "root", "root");
vfs.children["etc"].children["os-release"] = makeFile('NAME="Linux"\nVERSION="6.8.0"\n', "root", "root");
vfs.children["etc"].children["passwd"] = makeFile("root:x:0:0:root:/root:/bin/bash\nuser:x:1000:1000:user:/home/user:/bin/bash\n", "root", "root");

vfs.children["var"] = makeDir("root", "root");
vfs.children["var"].children["log"] = makeDir("root", "root");
vfs.children["var"].children["log"].children["syslog"] = makeFile(
  "Dec 18 20:00:00 linux systemd[1]: Started Session 1 of user.\nDec 18 20:00:01 linux kernel: Linux version 6.8.0-generic\n",
  "root", "adm"
);

vfs.children["tmp"] = makeDir("root", "root", "drwxrwxrwt");
vfs.children["usr"] = makeDir("root", "root");
vfs.children["usr"].children["bin"] = makeDir("root", "root");
["bash", "ls", "cat", "grep", "nano", "vim", "vi", "tar", "zip", "curl", "ssh"].forEach(b => {
  vfs.children["usr"].children["bin"].children[b] = makeFile("[ELF binary]", "root", "root", "-rwxr-xr-x", "124K");
});

/* =====================================================================
 * 3. SHELL STATE & AUTHENTICATION
 * ===================================================================== */
const state = {
  user: "user",
  host: "linux",
  cwd: "/home/user",
  env: {
    USER: "user",
    HOME: "/home/user",
    HOSTNAME: "linux",
    SHELL: "/bin/bash",
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    TERM: "xterm"
  },
  aliases: { ll: "ls -la", la: "ls -a" },
  history: [],
  historyIndex: -1,
  umask: "0022",
  startTime: Date.now()
};

let authMode = "locked";
let pendingUser = "";
let pendingPass = "";
const USERS_STORAGE_KEY = "term_users";

function splitLines(str) {
  if (!str) return [];
  return (str.endsWith("\n") ? str.slice(0, -1) : str).split("\n");
}

function splitUnquoted(str, sep) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (const ch of str) {
    if (quote) { cur += ch; if (ch === quote) quote = null; }
    else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === sep) { parts.push(cur); cur = ""; }
    else cur += ch;
  }
  parts.push(cur);
  return parts;
}

function parseRedirect(seg) {
  let quote = null;
  let idx = -1;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote) { if (ch === quote) quote = null; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ">") idx = i;
  }
  if (idx < 0) return { cmd: seg, mode: null, file: null };
  const append = idx > 0 && seg[idx - 1] === ">";
  return {
    cmd: seg.slice(0, append ? idx - 1 : idx).trim(),
    mode: append ? ">>" : ">",
    file: seg.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "")
  };
}

function loadUsers() {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveUsers(users) {
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
  } catch {}
}

function isPasswordMode() {
  return (
    authMode === "create_pass" ||
    authMode === "confirm_pass" ||
    authMode === "login_pass" ||
    authMode === "passwd_new" ||
    authMode === "passwd_confirm"
  );
}

function lockTerminal() {
  authMode = "locked";
  pendingUser = "";
  pendingPass = "";
  output.innerHTML = "";
  printLine("type login to get started");
  terminalInput.value = "";
  terminalInput.type = "text";
  syncInput();
  updatePrompt();
  focusInput();
}

function completeLogin(username) {
  state.user = username;
  state.env.USER = username;
  state.env.HOME = `/home/${username}`;
  if (!vfs.children["home"].children[username]) {
    vfs.children["home"].children[username] = makeDir(username, username);
  }
  state.cwd = state.env.HOME;
  authMode = "shell";
  pendingUser = "";
  pendingPass = "";
  terminalInput.type = "text";
  terminalInput.value = "";
  syncInput();
  updatePrompt();
  printLine("Type 'help' for commands, 'run iso' to boot an ISO.");
  focusInput();
}

function handleAuthLine(rawLine) {
  const val = rawLine.trim();

  if (authMode === "locked") {
    if (val === "login") {
      const users = loadUsers();
      authMode = users.length === 0 ? "create_user" : "login_user";
      terminalInput.type = "text";
      updatePrompt();
    }
    return;
  }

  if (authMode === "create_user") {
    printLine(getPromptString() + rawLine);
    if (!val) { printLine("Username cannot be empty."); return; }
    if (!/^[A-Za-z_][A-Za-z0-9_-]{0,31}$/.test(val) || ["create", "register", "login"].includes(val)) {
      printLine("Invalid username (letters, numbers, _ and - only, must start with a letter).");
      return;
    }
    if (loadUsers().some(u => u.username === val)) {
      printLine("Username already taken.");
      return;
    }
    pendingUser = val;
    authMode = "create_pass";
    terminalInput.type = "password";
    updatePrompt();
    return;
  }

  if (authMode === "create_pass") {
    printLine(getPromptString());
    if (!rawLine) { printLine("Password cannot be empty."); return; }
    pendingPass = rawLine;
    authMode = "confirm_pass";
    terminalInput.type = "password";
    updatePrompt();
    return;
  }

  if (authMode === "confirm_pass") {
    printLine(getPromptString());
    if (rawLine !== pendingPass) {
      printLine("Passwords do not match.");
      pendingPass = "";
      authMode = "create_pass";
      terminalInput.type = "password";
      updatePrompt();
      return;
    }
    const users = loadUsers();
    const existing = users.findIndex(u => u.username === pendingUser);
    if (existing >= 0) users[existing].password = pendingPass;
    else users.push({ username: pendingUser, password: pendingPass });
    saveUsers(users);
    printLine("Account created.");
    completeLogin(pendingUser);
    return;
  }

  if (authMode === "login_user") {
    printLine(getPromptString() + rawLine);
    if (!val) return;
    if (val === "create" || val === "register") {
      authMode = "create_user";
      terminalInput.type = "text";
      updatePrompt();
      return;
    }
    pendingUser = val;
    authMode = "login_pass";
    terminalInput.type = "password";
    updatePrompt();
    return;
  }

  if (authMode === "login_pass") {
    printLine(getPromptString());
    const users = loadUsers();
    const match = users.find(u => u.username === pendingUser && u.password === rawLine);
    if (!match) {
      printLine("Login incorrect");
      pendingUser = "";
      authMode = "login_user";
      terminalInput.type = "text";
      updatePrompt();
      return;
    }
    completeLogin(match.username);
    return;
  }

  if (authMode === "passwd_new") {
    printLine(getPromptString());
    if (!rawLine) { printLine("Password cannot be empty."); return; }
    pendingPass = rawLine;
    authMode = "passwd_confirm";
    terminalInput.type = "password";
    updatePrompt();
    return;
  }

  if (authMode === "passwd_confirm") {
    printLine(getPromptString());
    if (rawLine !== pendingPass) {
      printLine("Sorry, passwords do not match.");
      pendingPass = "";
      authMode = "passwd_new";
      terminalInput.type = "password";
      updatePrompt();
      return;
    }
    const users = loadUsers();
    const idx = users.findIndex(u => u.username === state.user);
    if (idx >= 0) users[idx].password = pendingPass;
    else users.push({ username: state.user, password: pendingPass });
    saveUsers(users);
    pendingPass = "";
    authMode = "shell";
    terminalInput.type = "text";
    updatePrompt();
    printLine("passwd: password updated successfully");
  }
}

function resolvePath(inputPath, base = state.cwd) {
  if (!inputPath || inputPath === "~") return state.env.HOME;
  let p = inputPath.replace(/^~(?=\/|$)/, state.env.HOME);
  if (!p.startsWith("/")) p = (base === "/" ? "" : base) + "/" + p;
  const stack = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return "/" + stack.join("/");
}

function getNode(path) {
  const abs = resolvePath(path);
  if (abs === "/") return vfs;
  let curr = vfs;
  for (const part of abs.slice(1).split("/")) {
    if (!curr || curr.type !== "dir" || !curr.children[part]) return null;
    curr = curr.children[part];
  }
  return curr;
}

function getParentAndName(path) {
  const abs = resolvePath(path);
  if (abs === "/") return { parent: null, name: "" };
  const idx = abs.lastIndexOf("/");
  const parentPath = idx === 0 ? "/" : abs.slice(0, idx);
  return { parent: getNode(parentPath), name: abs.slice(idx + 1), abs };
}

function displayCwd() {
  if (state.cwd === state.env.HOME) return "~";
  if (state.cwd.startsWith(state.env.HOME + "/")) return "~" + state.cwd.slice(state.env.HOME.length);
  return state.cwd;
}

function getSize(node) {
  if (node.type === "dir") return "4096";
  if (node.fakeSize) return node.fakeSize;
  return String((node.content || "").length);
}

const terminal = document.getElementById("terminal");
const output = document.getElementById("output");
const promptPrefix = document.getElementById("prompt-prefix");
const inputDisplay = document.getElementById("input-display");
const terminalInput = document.getElementById("terminal-input");
const overlay = document.getElementById("overlay");
const localIsoInput = document.getElementById("local-iso-input");
const custginuxOs = document.getElementById("custginux-os");

let activeOverlayMode = null;

function getPromptString() {
  if (authMode === "locked") return "";
  if (authMode === "create_user") return "Create username: ";
  if (authMode === "create_pass") return "Create password: ";
  if (authMode === "confirm_pass") return "Confirm password: ";
  if (authMode === "login_user") return "login: ";
  if (authMode === "login_pass") return "Password: ";
  if (authMode === "passwd_new") return "New password: ";
  if (authMode === "passwd_confirm") return "Retype new password: ";
  return `${state.user}@${state.host}:${displayCwd()}$ `;
}

function updatePrompt() {
  promptPrefix.textContent = getPromptString();
}

function printLine(text) {
  if (text === null || text === undefined) return;
  const div = document.createElement("div");
  div.className = "line";
  div.textContent = text;
  output.appendChild(div);
  terminal.scrollTop = terminal.scrollHeight;
}

function syncInput() {
  inputDisplay.textContent = isPasswordMode() ? "" : terminalInput.value;
}

function focusInput() {
  if (!activeOverlayMode) terminalInput.focus();
}

/* =====================================================================
 * 4. PARSER & COMMAND EXECUTION
 * ===================================================================== */
function tokenize(str) {
  const tokens = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length) { tokens.push(cur); cur = ""; }
    } else {
      cur += ch;
    }
  }
  if (cur.length) tokens.push(cur);
  return tokens;
}

function expandVars(str) {
  return str.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, k) => state.env[k] ?? "");
}

function executeLine(rawLine) {
  printLine(getPromptString() + rawLine);
  const trimmed = rawLine.trim();
  if (!trimmed) return;

  state.history.push(trimmed);
  state.historyIndex = state.history.length;

  if (trimmed === "run iso" || trimmed.startsWith("run iso ")) {
    openIsoUI();
    return;
  }

  if (trimmed === "bootcustginux") {
    openCustginux();
    return;
  }

  const segments = splitUnquoted(trimmed, "|").map(x => x.trim()).filter(Boolean);
  let stdin = null;
  let lastOut = "";

  for (let i = 0; i < segments.length; i++) {
    const rd = parseRedirect(segments[i]);
    if (rd.mode && !rd.file) {
      printLine("bash: syntax error near unexpected token `newline'");
      return;
    }

    const res = runSingle(rd.cmd, stdin);
    if (res.clear) { output.innerHTML = ""; return; }
    if (res.suppress) return;

    const outText = res.text ?? "";
    if (rd.mode) {
      const { parent, name } = getParentAndName(rd.file);
      if (!parent || parent.type !== "dir") {
        printLine(`bash: ${rd.file}: No such file or directory`);
        return;
      }
      const existing = parent.children[name];
      if (existing && existing.type === "dir") {
        printLine(`bash: ${rd.file}: Is a directory`);
        return;
      }
      const payload = outText + (outText && !outText.endsWith("\n") ? "\n" : "");
      if (rd.mode === ">" || !existing) {
        parent.children[name] = makeFile(payload, state.user, state.user);
      } else {
        existing.content += payload;
        existing.mtime = nowStr();
      }
      stdin = "";
      lastOut = "";
    } else {
      stdin = outText;
      lastOut = outText;
    }
  }

  if (lastOut !== "") printLine(lastOut.replace(/\n$/, ""));
}

function runSingle(seg, stdin) {
  let tokens = tokenize(seg);
  if (!tokens.length) return { text: "" };

  if (state.aliases[tokens[0]]) {
    tokens = tokenize(state.aliases[tokens[0]]).concat(tokens.slice(1));
  }

  const cmd = tokens[0];
  const args = tokens.slice(1).map(expandVars);
  const flags = args.filter(a => a.startsWith("-") && a.length > 1);
  const pos = args.filter(a => !(a.startsWith("-") && a.length > 1));
  const sf = flags.filter(f => !f.startsWith("--")).map(f => f.slice(1)).join("");

  const readInput = (fileArg) => {
    if (!fileArg && stdin !== null) return { ok: true, content: stdin && !stdin.endsWith("\n") ? stdin + "\n" : stdin };
    if (!fileArg) return { ok: false, err: `${cmd}: missing file operand` };
    const node = getNode(fileArg);
    if (!node) return { ok: false, err: `${cmd}: ${fileArg}: No such file or directory` };
    if (node.type === "dir") return { ok: false, err: `${cmd}: ${fileArg}: Is a directory` };
    return { ok: true, content: node.content };
  };

  switch (cmd) {
    case "clear": return { clear: true };
    case "exit":
    case "logout":
      lockTerminal();
      return { suppress: true };
    case "echo": {
      const a = args.slice();
      let esc = false;
      while (a.length && /^-[neE]+$/.test(a[0])) {
        const f = a.shift();
        if (f.includes("e")) esc = true;
        if (f.includes("E")) esc = false;
      }
      let t = a.join(" ");
      if (esc) t = t.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\\\/g, "\\");
      return { text: t };
    }
    case "printf": return { text: args.join(" ").replace(/\\n/g, "\n").replace(/\\t/g, "\t") };
    case "history": return { text: state.history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join("\n") };
    case "alias": {
      if (!args.length) return { text: Object.entries(state.aliases).map(([k, v]) => `alias ${k}='${v}'`).join("\n") };
      const m = args.join(" ").match(/^([A-Za-z0-9_]+)=(['"]?)(.*)\2$/);
      if (m) { state.aliases[m[1]] = m[3]; return { text: "" }; }
      return { text: "alias: usage: alias name='command'" };
    }
    case "unalias":
      if (pos[0]) delete state.aliases[pos[0]];
      return { text: "" };
    case "export": {
      if (!args.length) return { text: Object.entries(state.env).map(([k, v]) => `export ${k}="${v}"`).join("\n") };
      const m = args.join(" ").match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (m) state.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      return { text: "" };
    }
    case "env":
    case "printenv":
      return { text: Object.entries(state.env).map(([k, v]) => `${k}=${v}`).join("\n") };
    case "source":
      return { text: pos[0] ? `sourced ${pos[0]}` : "source: filename argument required" };
    case "help": {
      const lines = ["AVAILABLE COMMANDS:"];
      COMMAND_REF.forEach(cat => {
        lines.push("");
        lines.push(`[${cat.category}]`);
        cat.items.forEach(i => {
          lines.push(`  ${i.cmd.padEnd(14)} - ${i.desc}`);
        });
      });
      return { text: lines.join("\n") };
    }
    case "whatis":
      if (!pos[0]) return { text: "whatis what?" };
      return CMD_DESC_MAP[pos[0]]
        ? { text: `${pos[0]} (1) - ${CMD_DESC_MAP[pos[0]]}` }
        : { text: `${pos[0]}: nothing appropriate.` };
    case "man": {
      if (!pos[0]) return { text: "What manual page do you want?" };
      const desc = CMD_DESC_MAP[pos[0]];
      if (!desc) return { text: `No manual entry for ${pos[0]}` };
      return {
        text:
          `${pos[0].toUpperCase()}(1)              User Commands              ${pos[0].toUpperCase()}(1)\n\n` +
          `NAME\n    ${pos[0]} - ${desc}\n\n` +
          `SYNOPSIS\n    ${pos[0]} [OPTIONS]... [ARGS]...`
      };
    }
    case "which":
      if (!pos[0]) return { text: "" };
      return CMD_DESC_MAP[pos[0]] ? { text: `/usr/bin/${pos[0]}` } : { text: `which: no ${pos[0]} in (${state.env.PATH})` };
    case "whereis":
      return pos[0] ? { text: `${pos[0]}: /usr/bin/${pos[0]} /usr/share/man/man1/${pos[0]}.1.gz` } : { text: "whereis: not enough arguments" };
    case "type":
      if (!pos[0]) return { text: "" };
      if (state.aliases[pos[0]]) return { text: `${pos[0]} is aliased to \`${state.aliases[pos[0]]}'` };
      if (["cd", "echo", "pwd", "export", "alias", "history", "clear", "exit", "help", "type"].includes(pos[0]))
        return { text: `${pos[0]} is a shell builtin` };
      return CMD_DESC_MAP[pos[0]] ? { text: `${pos[0]} is /usr/bin/${pos[0]}` } : { text: `bash: type: ${pos[0]}: not found` };

    case "pwd": return { text: state.cwd };
    case "cd": {
      const target = pos[0] || state.env.HOME;
      const abs = resolvePath(target);
      const node = getNode(abs);
      if (!node) return { text: `bash: cd: ${target}: No such file or directory` };
      if (node.type !== "dir") return { text: `bash: cd: ${target}: Not a directory` };
      state.cwd = abs;
      updatePrompt();
      return { text: "" };
    }
    case "ls": {
      const showAll = sf.includes("a");
      const longFmt = sf.includes("l");
      const target = pos[0] || state.cwd;
      const node = getNode(target);
      if (!node) return { text: `ls: cannot access '${target}': No such file or directory` };
      if (node.type === "file") {
        return { text: longFmt ? `${node.perms} 1 ${node.owner} ${node.group} ${getSize(node).padStart(6)} ${node.mtime} ${target}` : target };
      }
      let keys = Object.keys(node.children).sort();
      if (!showAll) keys = keys.filter(k => !k.startsWith("."));
      if (longFmt) {
        return {
          text: `total ${keys.length * 4}\n` + keys.map(k => {
            const c = node.children[k];
            return `${c.perms} 1 ${c.owner.padEnd(6)} ${c.group.padEnd(6)} ${getSize(c).padStart(6)} ${c.mtime} ${k}${c.type === "dir" ? "/" : ""}`;
          }).join("\n")
        };
      }
      return { text: keys.map(k => k + (node.children[k].type === "dir" ? "/" : "")).join("  ") };
    }
    case "mkdir":
      if (!pos.length) return { text: "mkdir: missing operand" };
      for (const d of pos) {
        const { parent, name } = getParentAndName(d);
        if (!parent || parent.type !== "dir") return { text: `mkdir: cannot create directory '${d}': No such file or directory` };
        if (parent.children[name]) return { text: `mkdir: cannot create directory '${d}': File exists` };
        parent.children[name] = makeDir(state.user, state.user);
      }
      return { text: "" };
    case "rmdir":
      if (!pos.length) return { text: "rmdir: missing operand" };
      for (const d of pos) {
        const { parent, name } = getParentAndName(d);
        const node = parent?.children?.[name];
        if (!node) return { text: `rmdir: failed to remove '${d}': No such file or directory` };
        if (node.type !== "dir") return { text: `rmdir: failed to remove '${d}': Not a directory` };
        if (Object.keys(node.children).length > 0) return { text: `rmdir: failed to remove '${d}': Directory not empty` };
        delete parent.children[name];
      }
      return { text: "" };
    case "rm": {
      if (!pos.length) return { text: "rm: missing operand" };
      const rec = /[rR]/.test(sf);
      for (const f of pos) {
        if (resolvePath(f) === "/") return { text: "rm: it is dangerous to operate recursively on '/'" };
        const { parent, name } = getParentAndName(f);
        const node = parent?.children?.[name];
        if (!node) {
          if (!sf.includes("f")) return { text: `rm: cannot remove '${f}': No such file or directory` };
          continue;
        }
        if (node.type === "dir" && !rec) return { text: `rm: cannot remove '${f}': Is a directory` };
        delete parent.children[name];
      }
      if (!getNode(state.cwd)) { state.cwd = "/"; updatePrompt(); }
      return { text: "" };
    }
    case "touch":
      if (!pos.length) return { text: "touch: missing file operand" };
      for (const f of pos) {
        const { parent, name } = getParentAndName(f);
        if (!parent || parent.type !== "dir") return { text: `touch: cannot touch '${f}': No such file or directory` };
        if (parent.children[name]) parent.children[name].mtime = nowStr();
        else parent.children[name] = makeFile("", state.user, state.user);
      }
      return { text: "" };
    case "cp": {
      if (pos.length < 2) return { text: "cp: missing destination file operand" };
      const src = getNode(pos[0]);
      if (!src) return { text: `cp: cannot stat '${pos[0]}': No such file or directory` };
      const { parent, name } = getParentAndName(pos[1]);
      if (!parent || parent.type !== "dir") return { text: `cp: cannot create '${pos[1]}': No such file or directory` };
      const clone = JSON.parse(JSON.stringify(src));
      if (parent.children[name]?.type === "dir") parent.children[name].children[pos[0].split("/").pop()] = clone;
      else parent.children[name] = clone;
      return { text: "" };
    }
    case "mv": {
      if (pos.length < 2) return { text: "mv: missing destination file operand" };
      const srcInfo = getParentAndName(pos[0]);
      const src = srcInfo.parent?.children?.[srcInfo.name];
      if (!src) return { text: `mv: cannot stat '${pos[0]}': No such file or directory` };
      const dstInfo = getParentAndName(pos[1]);
      if (!dstInfo.parent || dstInfo.parent.type !== "dir") return { text: `mv: cannot move to '${pos[1]}': No such file or directory` };
      if (srcInfo.abs === dstInfo.abs) return { text: `mv: '${pos[0]}' and '${pos[1]}' are the same file` };
      if (src.type === "dir" && dstInfo.abs.startsWith(srcInfo.abs + "/")) return { text: `mv: cannot move '${pos[0]}' to a subdirectory of itself, '${pos[1]}'` };
      if (dstInfo.parent.children[dstInfo.name]?.type === "dir") dstInfo.parent.children[dstInfo.name].children[srcInfo.name] = src;
      else dstInfo.parent.children[dstInfo.name] = src;
      delete srcInfo.parent.children[srcInfo.name];
      return { text: "" };
    }
    case "ln": return { text: pos.length >= 2 ? `ln: '${pos[1]}' -> '${pos[0]}'` : "ln: missing file operand" };
    case "tree": {
      const startPath = pos[0] || state.cwd;
      const root = getNode(startPath);
      if (!root) return { text: `${startPath} [error opening dir]` };
      const lines = [startPath];
      let dirs = 0, files = 0;
      const walk = (node, prefix) => {
        if (node.type !== "dir") return;
        const keys = Object.keys(node.children).filter(k => !k.startsWith(".")).sort();
        keys.forEach((k, idx) => {
          const last = idx === keys.length - 1;
          const child = node.children[k];
          lines.push(`${prefix}${last ? "`-- " : "|-- "}${k}`);
          if (child.type === "dir") { dirs++; walk(child, prefix + (last ? "    " : "|   ")); }
          else files++;
        });
      };
      walk(root, "");
      lines.push(`\n${dirs} directories, ${files} files`);
      return { text: lines.join("\n") };
    }
    case "find":
    case "locate": {
      const base = cmd === "locate" ? "/" : (pos[0] && getNode(pos[0]) ? pos[0] : state.cwd);
      const nameArg = cmd === "find" && args.includes("-name") ? (args[args.indexOf("-name") + 1] || "") : "";
      const re = nameArg
        ? new RegExp("^" + nameArg.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i")
        : null;
      const needle = cmd === "locate" ? (pos[0] || "").toLowerCase() : "";
      const res = [];
      const walk = (node, p) => {
        const leaf = p === "/" ? "/" : p.split("/").pop();
        const hit = cmd === "locate" ? (!needle || p.toLowerCase().includes(needle)) : (!re || re.test(leaf));
        if (hit) res.push(p);
        if (node.type === "dir") Object.keys(node.children).sort().forEach(k => walk(node.children[k], (p === "/" ? "" : p) + "/" + k));
      };
      const start = getNode(base);
      if (start) walk(start, resolvePath(base));
      return { text: res.join("\n") };
    }
    case "stat": {
      if (!pos[0]) return { text: "stat: missing operand" };
      const node = getNode(pos[0]);
      if (!node) return { text: `stat: cannot stat '${pos[0]}': No such file or directory` };
      return { text: `  File: ${pos[0]}\n  Size: ${getSize(node)}  Type: ${node.type}\nAccess: ${node.perms}  Uid: ${node.owner}  Gid: ${node.group}\nModify: ${node.mtime}` };
    }
    case "basename": return { text: pos[0] ? pos[0].replace(/\/+$/, "").split("/").pop() : "" };
    case "dirname": {
      if (!pos[0]) return { text: "" };
      const idx = pos[0].replace(/\/+$/, "").lastIndexOf("/");
      return { text: idx <= 0 ? (pos[0].startsWith("/") ? "/" : ".") : pos[0].slice(0, idx) };
    }
    case "cat":
    case "less":
    case "more": {
      const r = readInput(pos[0]);
      return { text: r.ok ? r.content : r.err };
    }
    case "head":
    case "tail": {
      let n = 10;
      const files = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "-n" && args[i + 1] !== undefined) n = parseInt(args[++i], 10);
        else if (/^-n\d+$/.test(a)) n = parseInt(a.slice(2), 10);
        else if (/^-\d+$/.test(a)) n = parseInt(a.slice(1), 10);
        else if (!(a.startsWith("-") && a.length > 1)) files.push(a);
      }
      if (!Number.isFinite(n) || n < 0) return { text: `${cmd}: invalid number of lines` };
      const r = readInput(files[0]);
      if (!r.ok) return { text: r.err };
      const lines = splitLines(r.content);
      const out = cmd === "head" ? lines.slice(0, n) : (n === 0 ? [] : lines.slice(-n));
      return { text: out.join("\n") };
    }
    case "nl": {
      const r = readInput(pos[0]);
      return { text: r.ok ? splitLines(r.content).map((l, i) => `${String(i + 1).padStart(5)}  ${l}`).join("\n") : r.err };
    }
    case "tac": {
      const r = readInput(pos[0]);
      return { text: r.ok ? splitLines(r.content).reverse().join("\n") : r.err };
    }
    case "nano":
    case "vim":
    case "vi":
      openEditor(cmd, pos[0] || "untitled.txt");
      return { suppress: true };
    case "diff":
    case "cmp":
    case "comm":
      return { text: pos.length < 2 ? `${cmd}: missing operand` : `[${cmd}] compared ${pos[0]} and ${pos[1]}` };
    case "grep":
    case "egrep":
    case "fgrep": {
      if (!pos[0]) return { text: `Usage: ${cmd} PATTERN [FILE]` };
      const r = readInput(pos[1]);
      if (!r.ok) return { text: r.err };
      const ci = sf.includes("i");
      const inv = sf.includes("v");
      const num = sf.includes("n");
      const cnt = sf.includes("c");
      const test = (l) => {
        if (cmd === "fgrep") return ci ? l.toLowerCase().includes(pos[0].toLowerCase()) : l.includes(pos[0]);
        try { return new RegExp(pos[0], ci ? "i" : "").test(l); } catch { return l.includes(pos[0]); }
      };
      const found = [];
      splitLines(r.content).forEach((l, i) => {
        if (test(l) !== inv) found.push(num ? `${i + 1}:${l}` : l);
      });
      return { text: cnt ? String(found.length) : found.join("\n") };
    }
    case "wc": {
      const r = readInput(pos[0]);
      if (!r.ok) return { text: r.err };
      const c = r.content;
      const lines = (c.match(/\n/g) || []).length;
      const words = c.trim() ? c.trim().split(/\s+/).length : 0;
      const all = !/[lwc]/.test(sf);
      const parts = [];
      if (all || sf.includes("l")) parts.push(String(lines).padStart(4));
      if (all || sf.includes("w")) parts.push(String(words).padStart(4));
      if (all || sf.includes("c")) parts.push(String(c.length).padStart(4));
      return { text: parts.join(" ") + (pos[0] ? " " + pos[0] : "") };
    }
    case "sort": {
      const r = readInput(pos[0]);
      if (!r.ok) return { text: r.err };
      let arr = splitLines(r.content).sort();
      if (sf.includes("u")) arr = arr.filter((l, i) => i === 0 || l !== arr[i - 1]);
      if (sf.includes("r")) arr.reverse();
      return { text: arr.join("\n") };
    }
    case "uniq": {
      const r = readInput(pos[0]);
      if (!r.ok) return { text: r.err };
      const out = [];
      for (const line of splitLines(r.content)) if (out[out.length - 1] !== line) out.push(line);
      return { text: out.join("\n") };
    }
    case "tee": {
      const content = stdin !== null ? stdin : "";
      for (const f of pos) {
        const { parent, name } = getParentAndName(f);
        if (!parent || parent.type !== "dir") return { text: `tee: ${f}: No such file or directory` };
        const ex = parent.children[name];
        if (ex && ex.type === "dir") return { text: `tee: ${f}: Is a directory` };
        const payload = content + (content && !content.endsWith("\n") ? "\n" : "");
        if (ex && sf.includes("a")) { ex.content += payload; ex.mtime = nowStr(); }
        else parent.children[name] = makeFile(payload, state.user, state.user);
      }
      return { text: content };
    }
    case "sed":
    case "awk":
    case "cut":
    case "tr":
    case "xargs":
    case "paste":
    case "join":
    case "split":
      return { text: stdin !== null ? stdin : `[${cmd}] executed` };
    case "chmod":
      if (pos.length < 2) return { text: "chmod: missing operand" };
      return getNode(pos[1]) ? { text: `mode of '${pos[1]}' changed to ${pos[0]}` } : { text: `chmod: cannot access '${pos[1]}'` };
    case "chown":
    case "chgrp":
      if (pos.length < 2) return { text: `${cmd}: missing operand` };
      return getNode(pos[1]) ? { text: "" } : { text: `${cmd}: cannot access '${pos[1]}'` };
    case "umask":
      if (pos[0]) { state.umask = pos[0]; return { text: "" }; }
      return { text: state.umask };
    case "getfacl":
    case "setfacl":
    case "chattr":
    case "lsattr":
      return { text: `# file: ${pos[0] || "."}\nuser::rwx\ngroup::r-x\nother::r-x` };
    case "tar":
    case "gzip":
    case "gunzip":
    case "bzip2":
    case "bunzip2":
    case "xz":
    case "zip":
    case "unzip":
    case "7z":
      return { text: `[${cmd}] done: ${args.join(" ") || "(no args)"}` };
    case "uname": return { text: args.includes("-a") ? "Linux linux 6.8.0-generic x86_64 GNU/Linux" : "Linux" };
    case "hostname": return { text: state.host };
    case "whoami": return { text: state.user };
    case "id": return { text: `uid=1000(${state.user}) gid=1000(${state.user}) groups=1000(${state.user}),27(sudo)` };
    case "uptime": return { text: `up ${Math.floor((Date.now() - state.startTime) / 60000)} min, 1 user, load average: 0.05, 0.04, 0.01` };
    case "w":
    case "who":
    case "last": return { text: `${state.user} pts/0 127.0.0.1` };
    case "date": return { text: new Date().toString() };
    case "cal": {
      const d = new Date();
      const y = d.getFullYear();
      const m = d.getMonth();
      const title = d.toLocaleString("en-US", { month: "long" }) + " " + y;
      const first = new Date(y, m, 1).getDay();
      const days = new Date(y, m + 1, 0).getDate();
      let out = title.padStart(Math.floor((20 + title.length) / 2)) + "\nSu Mo Tu We Th Fr Sa\n" + "   ".repeat(first);
      for (let day = 1; day <= days; day++) {
        out += String(day).padStart(2) + ((first + day) % 7 === 0 && day !== days ? "\n" : " ");
      }
      return { text: out.trimEnd() };
    }
    case "free": return { text: "              total        used        free\nMem:          16384        2048       14336\nSwap:          4096           0        4096" };
    case "df": return { text: "Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1       100G   12G   88G  12% /" };
    case "du": return { text: `16K\t${pos[0] || "."}` };
    case "lscpu": return { text: "Architecture: x86_64\nCPU(s): 4\nModel name: Virtual CPU" };
    case "lsblk": return { text: "NAME   SIZE TYPE MOUNTPOINT\nsda    100G disk\n`-sda1 100G part /" };
    case "dmesg": return { text: "[    0.000000] Linux version 6.8.0-generic\n[    0.512000] eth0: link up" };
    case "lshw":
    case "lspci":
    case "lsusb":
    case "vmstat":
    case "iostat":
    case "timedatectl":
      return { text: `[${cmd}] OK` };
    case "ps": return { text: "  PID TTY      TIME CMD\n    1 pts/0  00:00:00 init\n  120 pts/0  00:00:00 bash\n  245 pts/0  00:00:00 ps" };
    case "top":
    case "htop": return { text: "PID USER   %CPU %MEM COMMAND\n  1 root    0.0  0.1 init\n120 user    0.1  0.0 bash" };
    case "jobs": return { text: "" };
    case "kill":
    case "killall":
    case "pkill":
    case "bg":
    case "fg":
    case "nohup":
    case "nice":
    case "renice":
    case "watch":
    case "strace":
    case "lsof":
      return { text: `[${cmd}] executed` };
    case "sudo": return args.length ? runSingle(args.join(" "), stdin) : { text: "usage: sudo <command>" };
    case "passwd":
      authMode = "passwd_new";
      pendingPass = "";
      terminalInput.type = "password";
      updatePrompt();
      return { suppress: true };
    case "su":
    case "useradd":
    case "userdel":
    case "usermod":
    case "groupadd":
    case "groupdel":
    case "groupmod":
    case "visudo":
    case "chage":
      return { text: `[${cmd}] executed` };
    case "ping": {
      const t = pos[0] || "localhost";
      return { text: `PING ${t} (127.0.0.1) 56(84) bytes of data.\n64 bytes from ${t}: icmp_seq=1 ttl=64 time=0.05 ms\n64 bytes from ${t}: icmp_seq=2 ttl=64 time=0.04 ms` };
    }
    case "ifconfig":
    case "ip": return { text: "eth0: inet 10.0.2.15  netmask 255.255.255.0" };
    case "netstat":
    case "ss": return { text: "State   Local Address:Port   Peer Address:Port\nLISTEN  0.0.0.0:22           0.0.0.0:*" };
    case "curl":
    case "wget":
    case "ssh":
    case "scp":
    case "sftp":
    case "rsync":
    case "traceroute":
    case "mtr":
    case "nslookup":
    case "dig":
    case "whois":
    case "nc":
    case "ufw":
    case "iptables":
    case "nmcli":
    case "arp":
      return { text: `[${cmd}] executed for ${args.join(" ") || "localhost"}` };
    case "fdisk":
    case "parted":
    case "mkfs":
    case "fsck":
    case "mount":
    case "umount":
    case "dd":
    case "blkid":
    case "swapon":
    case "swapoff":
    case "hdparm":
    case "apt":
    case "apt-get":
    case "dpkg":
    case "yum":
    case "dnf":
    case "rpm":
    case "pacman":
    case "zypper":
    case "snap":
    case "flatpak":
    case "systemctl":
    case "journalctl":
    case "service":
    case "crontab":
    case "at":
    case "init":
      return { text: `[${cmd}] executed` };
    case "reboot":
    case "shutdown":
    case "poweroff":
      return { text: `[${cmd}] simulated system halt cancelled` };
    default:
      return { text: `bash: ${cmd}: command not found` };
  }
}

/* =====================================================================
 * 5. PLAIN B&W RUN ISO UI (LINUX MINT CINNAMON FROM ./iso/)
 * ===================================================================== */
async function checkMintIsoInFolder() {
  const looksLikeWebPage = (res) => /text\/html/i.test(res.headers.get("content-type") || "");
  for (const candidate of MINT_ISO_CANDIDATES) {
    try {
      const headRes = await fetch(candidate, { method: "HEAD", cache: "no-store" });
      if (headRes.ok && !looksLikeWebPage(headRes)) {
        const len = Number(headRes.headers.get("content-length") || 0);
        if (len > 0) return { ok: true, path: candidate, size: len };
      }
      // HEAD gave no size: read only the first chunk, never the whole ISO
      const ctrl = new AbortController();
      const getRes = await fetch(candidate, {
        headers: { Range: "bytes=0-15" },
        cache: "no-store",
        signal: ctrl.signal
      });
      if ((getRes.ok || getRes.status === 206) && !looksLikeWebPage(getRes) && getRes.body) {
        const reader = getRes.body.getReader();
        const { value } = await reader.read();
        ctrl.abort();
        if (value && value.byteLength > 0) return { ok: true, path: candidate, size: value.byteLength };
      } else {
        ctrl.abort();
      }
    } catch {
      // Try next candidate
    }
  }
  return { ok: false, reason: "missing_or_blocked" };
}

function openIsoUI() {
  activeOverlayMode = "iso";
  terminalInput.blur();
  const options = VIRTUAL_ISOS.map(i => ({ label: `${i.name.padEnd(24)} ${i.size}`, ...i }));
  options.push({ label: "[ Browse local .iso file... ]", isLocal: true });
  let selected = 0;

  const render = () => {
    overlay.innerHTML = "";
    const pre = document.createElement("div");
    pre.textContent =
      "+--------------------------------------------+\n" +
      "|            SELECT ISO TO BOOT              |\n" +
      "+--------------------------------------------+";
    overlay.appendChild(pre);

    options.forEach((opt, idx) => {
      const row = document.createElement("div");
      row.className = "iso-item" + (idx === selected ? " selected" : "");
      row.textContent = `| ${idx + 1}. ${opt.label.padEnd(39)} |`;
      row.onclick = () => { selected = idx; choose(); };
      overlay.appendChild(row);
    });

    const foot = document.createElement("div");
    foot.textContent =
      "+--------------------------------------------+\n" +
      "Use Up/Down or 1-" + options.length + ", Enter to boot, Esc to cancel.";
    overlay.appendChild(foot);
  };

  const close = () => {
    overlay.classList.remove("active");
    overlay.innerHTML = "";
    activeOverlayMode = null;
    document.removeEventListener("keydown", onKey);
    focusInput();
  };

  const launchLinuxMintCinnamon = async () => {
    close();
    printLine("[ISO] Checking ./iso/ for Linux Mint Cinnamon ISO...");
    const check = await checkMintIsoInFolder();
    if (!check.ok) {
      printLine("there was an error running linux mint please try again later");
      return;
    }
    printLine(`[ISO] Mounted ${check.path}`);
    printLine("[GRUB] Booting Linux Mint 22 Cinnamon Edition...");
    printLine("[ OK ] Started Cinnamon Desktop Manager.");
    printLine("Linux Mint Cinnamon session ready.");
  };

  const bootIso = (name, size, kernel) => {
    close();
    printLine(`[BIOS] Mounting ${name} (${size})...`);
    printLine(`[GRUB] Loading kernel ${kernel}...`);
    printLine(`[ OK ] Started local filesystems.`);
    printLine(`[ OK ] Reached multi-user target.`);
    printLine(`Booted ${name}.`);
  };

  const choose = () => {
    const opt = options[selected];
    if (opt.isMint) {
      launchLinuxMintCinnamon();
    } else if (opt.isLocal) {
      localIsoInput.value = "";
      localIsoInput.onchange = () => {
        const f = localIsoInput.files?.[0];
        if (f) {
          if (/mint|cinnamon/i.test(f.name) && f.size === 0) {
            close();
            printLine("there was an error running linux mint please try again later");
            return;
          }
          bootIso(f.name, (f.size / (1024 * 1024)).toFixed(1) + "M", "6.8.0-local");
        }
      };
      localIsoInput.click();
    } else {
      bootIso(opt.name, opt.size, opt.kernel);
    }
  };

  const onKey = (e) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      selected = (selected - 1 + options.length) % options.length;
      render();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      selected = (selected + 1) % options.length;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
      printLine("run iso cancelled.");
    } else if (/^[1-9]$/.test(e.key) && parseInt(e.key, 10) <= options.length) {
      e.preventDefault();
      selected = parseInt(e.key, 10) - 1;
      choose();
    }
  };

  overlay.classList.add("active");
  document.addEventListener("keydown", onKey);
  render();
}

/* =====================================================================
 * 6. PLAIN B&W EDITOR MODE (nano / vim / vi)
 * ===================================================================== */
function openEditor(tool, filePath) {
  const node = getNode(filePath);
  const pinfo = getParentAndName(filePath);
  if (node && node.type === "dir") { printLine(`${tool}: ${filePath}: Is a directory`); return; }
  if (!pinfo.parent || pinfo.parent.type !== "dir") { printLine(`${tool}: ${filePath}: No such file or directory`); return; }
  activeOverlayMode = "editor";
  terminalInput.blur();
  const abs = resolvePath(filePath);

  overlay.innerHTML = "";
  const header = document.createElement("div");
  header.textContent = `${tool.toUpperCase()} - ${abs}`;
  const textarea = document.createElement("textarea");
  textarea.id = "editor-text";
  textarea.spellcheck = false;
  textarea.value = node && node.type === "file" ? node.content : "";
  const footer = document.createElement("div");
  footer.textContent = "Ctrl+S: Save | Ctrl+X or Esc: Exit";

  overlay.appendChild(header);
  overlay.appendChild(textarea);
  overlay.appendChild(footer);
  overlay.classList.add("active");
  textarea.focus();

  let dirty = false;
  let confirmExit = false;
  const footerDefault = "Ctrl+S: Save | Ctrl+X or Esc: Exit";

  const save = () => {
    const { parent, name } = getParentAndName(filePath);
    if (parent && parent.type === "dir") {
      const ex = parent.children[name];
      if (ex && ex.type === "file") { ex.content = textarea.value; ex.mtime = nowStr(); }
      else parent.children[name] = makeFile(textarea.value, state.user, state.user);
      dirty = false;
      confirmExit = false;
      footer.textContent = `Saved ${abs} (${textarea.value.length} bytes) | Ctrl+X or Esc: Exit`;
    }
  };

  const close = () => {
    overlay.classList.remove("active");
    overlay.innerHTML = "";
    activeOverlayMode = null;
    focusInput();
  };

  textarea.addEventListener("input", () => {
    dirty = true;
    confirmExit = false;
    footer.textContent = footerDefault;
  });

  textarea.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      save();
    } else if ((e.ctrlKey && e.key.toLowerCase() === "x") || e.key === "Escape") {
      e.preventDefault();
      if (dirty && !confirmExit) {
        confirmExit = true;
        footer.textContent = "Unsaved changes! Ctrl+S to save, or press Ctrl+X / Esc again to discard.";
        return;
      }
      close();
    } else if (e.key === "Tab") {
      e.preventDefault();
      textarea.setRangeText("\t", textarea.selectionStart, textarea.selectionEnd, "end");
      dirty = true;
      confirmExit = false;
    }
  });
}

/* =====================================================================
 * 6b. BOOTCUSTGINUX FULL-SCREEN OS VIEW
 * ===================================================================== */
function openCustginux() {
  activeOverlayMode = "custginux";
  terminalInput.blur();
  const promptRow = document.getElementById("prompt-row");
  promptRow.style.display = "none";

  const bootLogs = [
    { delay: 40,  text: "[    0.000000] Booting Custginux kernel 6.12.0-custginux #1 SMP PREEMPT_DYNAMIC x86_64" },
    { delay: 55,  text: "[    0.084112] BIOS-provided physical RAM map: 16384MB usable" },
    { delay: 70,  text: "[    0.142890] ACPI: Core revision 20240827" },
    { delay: 60,  text: "[    0.219405] smp: Bringing up secondary CPUs..." },
    { delay: 80,  text: "[    0.310221] smp: Brought up 1 node, 4 CPUs" },
    { delay: 65,  text: "[    0.428710] PCI: Using configuration type 1 for base access" },
    { delay: 75,  text: "[    0.583194] usbcore: registered new interface driver usbfs" },
    { delay: 90,  text: "[    0.712440] EXT4-fs (sda1): mounted filesystem with ordered data mode" },
    { delay: 85,  text: "[    0.894012] VFS: Mounted root (ext4 filesystem) readonly on device 8:1." },
    { delay: 110, text: "[    1.042880] systemd[1]: Inserted module 'autofs4'" },
    { delay: 70,  text: "[  OK  ] Started Journal Service." },
    { delay: 65,  text: "[  OK  ] Started udev Kernel Device Manager." },
    { delay: 80,  text: "[  OK  ] Reached target Local File Systems." },
    { delay: 95,  text: "[  OK  ] Started Network Manager." },
    { delay: 75,  text: "[  OK  ] Reached target Multi-User System." },
    { delay: 100, text: "[  OK  ] Starting Custginux Display Server..." },
    { delay: 110, text: "[  OK  ] Started Custginux Wayland Compositor." },
    { delay: 90,  text: "[  OK  ] Loaded wallpaper asset (blur filter: 4px)." },
    { delay: 85,  text: "[  OK  ] Initialized macOS-style dock (0 apps)." },
    { delay: 120, text: "[  OK  ] Reached target Graphical Interface." }
  ];

  let idx = 0;
  const step = () => {
    if (idx < bootLogs.length) {
      printLine(bootLogs[idx].text);
      const delay = bootLogs[idx].delay;
      idx++;
      setTimeout(step, delay);
    } else {
      setTimeout(() => {
        terminal.style.display = "none";
        custginuxOs.classList.add("active");

        const onKey = (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            custginuxOs.classList.remove("active");
            terminal.style.display = "";
            promptRow.style.display = "";
            activeOverlayMode = null;
            printLine("[ OK ] Custginux session ended. Back to terminal.");
            document.removeEventListener("keydown", onKey);
            focusInput();
          }
        };

        document.addEventListener("keydown", onKey);
      }, 120);
    }
  };

  step();
}

/* =====================================================================
 * 7. KEYBOARD & TAB COMPLETION
 * ===================================================================== */
document.addEventListener("click", (e) => {
  if (e.target.closest && e.target.closest("#sidebar, #side-panel")) return;
  if (!activeOverlayMode) terminalInput.focus();
});

terminalInput.addEventListener("input", syncInput);

terminalInput.addEventListener("keydown", (e) => {
  if (activeOverlayMode) return;
  if (e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation(); // keep this Enter from reaching overlay listeners (e.g. the ISO menu) opened by this very command
    const val = terminalInput.value;
    terminalInput.value = "";
    syncInput();
    if (authMode !== "shell") handleAuthLine(val);
    else executeLine(val);
  } else if (authMode !== "shell") {
    if (e.key === "Tab") e.preventDefault();
    if (e.ctrlKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      terminalInput.value = "";
      syncInput();
      if (authMode === "passwd_new" || authMode === "passwd_confirm") {
        authMode = "shell";
        pendingPass = "";
        terminalInput.type = "text";
        updatePrompt();
        printLine("^C");
      } else if (authMode !== "locked") {
        lockTerminal();
      }
    }
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (state.historyIndex > 0) {
      state.historyIndex--;
      terminalInput.value = state.history[state.historyIndex] || "";
      syncInput();
    }
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    if (state.historyIndex < state.history.length - 1) {
      state.historyIndex++;
      terminalInput.value = state.history[state.historyIndex] || "";
    } else {
      state.historyIndex = state.history.length;
      terminalInput.value = "";
    }
    syncInput();
  } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
    e.preventDefault();
    output.innerHTML = "";
  } else if (e.ctrlKey && e.key.toLowerCase() === "c") {
    e.preventDefault();
    printLine(getPromptString() + terminalInput.value + "^C");
    terminalInput.value = "";
    syncInput();
  } else if (e.key === "Tab") {
    e.preventDefault();
    const val = terminalInput.value;
    const multi = val ? ALL_CMD_NAMES.filter(c => c.includes(" ") && c.startsWith(val)) : [];
    if (multi.length === 1) { terminalInput.value = multi[0] + " "; syncInput(); return; }
    const parts = val.split(/\s+/);
    const last = parts[parts.length - 1];
    if (parts.length <= 1) {
      const matches = ALL_CMD_NAMES.filter(c => c.startsWith(last));
      if (matches.length === 1) { terminalInput.value = matches[0] + " "; syncInput(); }
      else if (matches.length > 1) { printLine(getPromptString() + val); printLine(matches.join("  ")); }
    } else {
      const slash = last.lastIndexOf("/");
      const dirPart = slash >= 0 ? last.slice(0, slash + 1) : "";
      const prefix = slash >= 0 ? last.slice(slash + 1) : last;
      const dirNode = getNode(dirPart || state.cwd);
      if (!dirNode || dirNode.type !== "dir") return;
      const matches = Object.keys(dirNode.children).filter(k => k.startsWith(prefix));
      if (matches.length === 1) {
        parts[parts.length - 1] = dirPart + matches[0] + (dirNode.children[matches[0]].type === "dir" ? "/" : "");
        terminalInput.value = parts.join(" ");
        syncInput();
      } else if (matches.length > 1) {
        printLine(getPromptString() + val);
        printLine(matches.join("  "));
      }
    }
  }
});

window.onload = () => {
  lockTerminal();
};