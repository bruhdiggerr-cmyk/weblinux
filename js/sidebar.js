/* Sidebar: project files, update logs (GitHub commits), GitHub link */
(function () {
  const REPO = "bruhdiggerr-cmyk/weblinux";
  const API = "https://api.github.com/repos/" + REPO;

  // Shown if GitHub can't be reached or the repo has no files yet
  const FALLBACK_FILES = [
    { path: "index.html" },
    { path: "css", dir: true },
    { path: "css/terminal.css" },
    { path: "js", dir: true },
    { path: "js/commands.js" },
    { path: "js/terminal.js" },
    { path: "js/sidebar.js" },
    { path: "assets", dir: true },
    { path: "iso", dir: true }
  ];

  const panel = document.getElementById("side-panel");
  const body = document.getElementById("panel-body");
  const title = document.getElementById("panel-title");
  const btnFiles = document.getElementById("btn-files");
  const btnLogs = document.getElementById("btn-logs");
  let current = null;
  const cache = {};

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function note(text) {
    body.innerHTML = "";
    body.appendChild(el("div", "panel-note", text));
  }

  function closePanel() {
    panel.hidden = true;
    current = null;
    btnFiles.classList.remove("active");
    btnLogs.classList.remove("active");
    if (typeof focusInput === "function") focusInput();
  }

  function openPanel(which) {
    if (current === which) { closePanel(); return; }
    current = which;
    panel.hidden = false;
    btnFiles.classList.toggle("active", which === "files");
    btnLogs.classList.toggle("active", which === "logs");
    if (which === "files") { title.textContent = "project files"; loadFiles(); }
    else { title.textContent = "update logs"; loadLogs(); }
  }

  async function getJson(url) {
    const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  function fmtSize(n) {
    if (n === undefined) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }

  function renderFiles(list, offline) {
    body.innerHTML = "";
    if (offline) body.appendChild(el("div", "panel-note", "couldn't reach github, showing the default file list"));
    list.forEach(item => {
      const parts = item.path.split("/");
      const row = el("div", "file-row" + (item.dir ? " dir" : ""));
      const name = el("span", "fname", "  ".repeat(parts.length - 1) + parts[parts.length - 1] + (item.dir ? "/" : ""));
      row.appendChild(name);
      row.appendChild(el("span", "size", item.dir ? "" : fmtSize(item.size)));
      body.appendChild(row);
    });
  }

  async function loadFiles() {
    if (cache.files) { renderFiles(cache.files); return; }
    note("loading...");
    try {
      let data;
      try { data = await getJson(API + "/git/trees/HEAD?recursive=1"); }
      catch { data = await getJson(API + "/git/trees/main?recursive=1"); }
      const list = (data.tree || [])
        .map(t => ({ path: t.path, dir: t.type === "tree", size: t.size }))
        .sort((a, b) => a.path.localeCompare(b.path));
      if (!list.length) throw new Error("empty");
      cache.files = list;
      if (current === "files") renderFiles(list);
    } catch {
      if (current === "files") renderFiles(FALLBACK_FILES, true);
    }
  }

  function ago(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 30) return Math.floor(s / 86400) + "d ago";
    return new Date(iso).toISOString().slice(0, 10);
  }

  function renderLogs(commits) {
    body.innerHTML = "";
    const refresh = el("button", "panel-refresh", "refresh");
    refresh.type = "button";
    refresh.onclick = () => { delete cache.logs; loadLogs(); };
    body.appendChild(refresh);

    if (!commits.length) { body.appendChild(el("div", "panel-note", "no commits yet")); return; }

    commits.forEach(c => {
      const login = c.author && c.author.login;
      const username = login || (c.commit.author && c.commit.author.name) || "unknown";
      const row = el("a", "commit");
      row.href = c.html_url;
      row.target = "_blank";
      row.rel = "noopener";

      let pfp;
      if (c.author && c.author.avatar_url) {
        pfp = el("img", "pfp");
        pfp.src = c.author.avatar_url + (c.author.avatar_url.includes("?") ? "&" : "?") + "s=56";
        pfp.alt = "";
        pfp.loading = "lazy";
      } else {
        pfp = el("div", "pfp", username.charAt(0).toUpperCase());
      }

      const meta = el("div", "meta");
      const who = el("div", "who");
      who.appendChild(el("span", "", username));
      who.appendChild(el("span", "when", ago(c.commit.author.date)));
      meta.appendChild(who);
      meta.appendChild(el("div", "msg", c.commit.message.split("\n")[0]));
      meta.appendChild(el("div", "sha", c.sha.slice(0, 7)));

      row.appendChild(pfp);
      row.appendChild(meta);
      body.appendChild(row);
    });
  }

  // GitHub returns 100 per page max, so keep paging until every commit is loaded
  async function fetchAllCommits() {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const batch = await getJson(API + "/commits?per_page=100&page=" + page);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  async function loadLogs() {
    if (cache.logs && Date.now() - cache.logsAt < 60000) { renderLogs(cache.logs); return; }
    note("loading...");
    try {
      const commits = await fetchAllCommits();
      cache.logs = commits;
      cache.logsAt = Date.now();
      if (current === "logs") renderLogs(commits);
    } catch (err) {
      if (current === "logs") note("couldn't load commits (" + err.message + ").\nGitHub limits anonymous requests, try again in a bit.");
    }
  }

  btnFiles.addEventListener("click", () => openPanel("files"));
  btnLogs.addEventListener("click", () => openPanel("logs"));
  document.getElementById("panel-close").addEventListener("click", closePanel);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && current && typeof activeOverlayMode !== "undefined" && !activeOverlayMode) closePanel();
  });
})();
