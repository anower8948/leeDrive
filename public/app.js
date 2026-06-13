// leeDrive frontend
(() => {
  // ── State ─────────────────────────────────────
  let view = "drive";        // "drive" | "shared"
  let path = [];             // current folder segments
  let items = { folders: [], files: [] };
  let shares = [];
  let shareTarget = null;    // path string for the share modal
  let renameTarget = null;

  const $ = (id) => document.getElementById(id);
  const rows = $("rows");

  // ── Helpers ───────────────────────────────────
  const joinPath = (extra) => [...path, ...(extra ? [extra] : [])].join("/");

  function fmtSize(n) {
    if (!n) return "—";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
  }
  function fmtDate(d) {
    if (!d) return "—";
    return new Date(d).toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  }
  function chipFor(name, isFolder) {
    if (isFolder) return { cls: "folder", label: "dir" };
    const ext = (name.split(".").pop() || "").toLowerCase();
    const map = {
      img: ["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "heic"],
      vid: ["mp4", "mov", "avi", "mkv", "webm", "m4v"],
      aud: ["mp3", "wav", "flac", "m4a", "ogg"],
      doc: ["doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv"],
      txt: ["txt", "md", "json", "log", "js", "py", "html", "css"],
      arc: ["zip", "rar", "7z", "tar", "gz"],
      pdf: ["pdf"],
    };
    for (const [cls, exts] of Object.entries(map)) {
      if (exts.includes(ext)) return { cls, label: ext.slice(0, 3) };
    }
    return { cls: "", label: ext ? ext.slice(0, 3) : "?" };
  }

  function toast(msg, isError = false) {
    const el = document.createElement("div");
    el.className = "toast" + (isError ? " error" : "");
    el.textContent = msg;
    $("toasts").appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...opts,
    });
    if (res.status === 401) { location.href = "/login"; throw new Error("unauthenticated"); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  // ── Rendering ─────────────────────────────────
  function renderCrumbs() {
    const c = $("crumbs");
    c.innerHTML = "";
    if (view === "shared") {
      const here = document.createElement("span");
      here.className = "here";
      here.textContent = "Shared with me";
      c.appendChild(here);
      return;
    }
    const root = document.createElement("button");
    root.textContent = "My Drive";
    root.onclick = () => { path = []; load(); };
    c.appendChild(root);
    path.forEach((seg, i) => {
      const sep = document.createElement("span");
      sep.className = "sep";
      sep.textContent = "›";
      c.appendChild(sep);
      if (i === path.length - 1) {
        const here = document.createElement("span");
        here.className = "here";
        here.textContent = seg;
        c.appendChild(here);
      } else {
        const b = document.createElement("button");
        b.textContent = seg;
        b.onclick = () => { path = path.slice(0, i + 1); load(); };
        c.appendChild(b);
      }
    });
  }

  function actionBtn(label, title, onClick, danger = false) {
    const b = document.createElement("button");
    b.className = "icon-btn" + (danger ? " danger" : "");
    b.textContent = label;
    b.title = title;
    b.onclick = (e) => { e.stopPropagation(); onClick(); };
    return b;
  }

  function renderDrive() {
    rows.innerHTML = "";
    const filter = $("filter").value.trim().toLowerCase();
    const all = [
      ...items.folders.map((f) => ({ ...f })),
      ...items.files.map((f) => ({ ...f })),
    ].filter((f) => !filter || f.name.toLowerCase().includes(filter));

    $("empty").style.display = all.length ? "none" : "block";
    $("list-head").style.visibility = all.length ? "visible" : "hidden";

    for (const item of all) {
      const isFolder = item.type === "folder";
      const row = document.createElement("div");
      row.className = "row";

      const nameCell = document.createElement("div");
      nameCell.className = "namecell";
      const chip = chipFor(item.name, isFolder);
      const chipEl = document.createElement("span");
      chipEl.className = "chip " + chip.cls;
      chipEl.textContent = chip.label;
      const nameBtn = document.createElement("button");
      nameBtn.className = "fname";
      nameBtn.textContent = item.name;
      nameBtn.onclick = () => {
        if (isFolder) { path.push(item.name); load(); }
        else window.open(`/api/files/download?inline=1&path=${encodeURIComponent(joinPath(item.name))}`, "_blank");
      };
      nameCell.append(chipEl, nameBtn);

      const size = document.createElement("span");
      size.className = "meta";
      size.textContent = isFolder ? "—" : fmtSize(item.size);

      const mod = document.createElement("span");
      mod.className = "meta";
      mod.textContent = isFolder ? "—" : fmtDate(item.modified);

      const actions = document.createElement("div");
      actions.className = "actions";
      if (!isFolder) {
        actions.append(
          actionBtn("⬇", "Download", () =>
            (location.href = `/api/files/download?path=${encodeURIComponent(joinPath(item.name))}`)),
          actionBtn("🔗", "Share", () => openShare(joinPath(item.name))),
          actionBtn("✏️", "Rename", () => openRename(joinPath(item.name)))
        );
      }
      actions.append(
        actionBtn("🗑", "Delete", () => del(item), true)
      );

      row.append(nameCell, size, mod, actions);
      rows.appendChild(row);
    }
  }

  function renderShared() {
    rows.innerHTML = "";
    const filter = $("filter").value.trim().toLowerCase();
    const list = shares.filter((s) => !filter || s.name.toLowerCase().includes(filter));
    $("empty").style.display = list.length ? "none" : "block";
    $("list-head").style.visibility = list.length ? "visible" : "hidden";

    for (const s of list) {
      const row = document.createElement("div");
      row.className = "row";

      const nameCell = document.createElement("div");
      nameCell.className = "namecell";
      const chip = chipFor(s.name, false);
      const chipEl = document.createElement("span");
      chipEl.className = "chip " + chip.cls;
      chipEl.textContent = chip.label;
      const nameBtn = document.createElement("button");
      nameBtn.className = "fname";
      nameBtn.textContent = s.name;
      nameBtn.onclick = () => (location.href = `/api/shared/${s.id}/download`);
      nameCell.append(chipEl, nameBtn);

      const from = document.createElement("span");
      from.className = "meta";
      from.textContent = s.ownerName || s.ownerEmail;

      const when = document.createElement("span");
      when.className = "meta";
      when.textContent = fmtDate(s.sharedAt);

      const actions = document.createElement("div");
      actions.className = "actions";
      actions.append(
        actionBtn("⬇", "Download", () => (location.href = `/api/shared/${s.id}/download`)),
        actionBtn("🗑", "Remove from my list", async () => {
          await api(`/api/shared/${s.id}`, { method: "DELETE" });
          toast("Removed from Shared with me");
          load();
        }, true)
      );

      row.append(nameCell, from, when, actions);
      rows.appendChild(row);
    }
  }

  async function load() {
    renderCrumbs();
    try {
      if (view === "drive") {
        items = await api(`/api/files?path=${encodeURIComponent(joinPath())}`);
        renderDrive();
      } else {
        const data = await api("/api/shared");
        shares = data.shares;
        renderShared();
      }
    } catch (err) {
      if (err.message !== "unauthenticated") toast(err.message, true);
    }
  }

  // ── Actions ───────────────────────────────────
  async function del(item) {
    const what = item.type === "folder" ? `folder "${item.name}" and everything in it` : `"${item.name}"`;
    if (!confirm(`Delete ${what}? This cannot be undone.`)) return;
    await api(`/api/files?type=${item.type}&path=${encodeURIComponent(joinPath(item.name))}`, { method: "DELETE" });
    toast("Deleted " + item.name);
    load();
  }

  function uploadFiles(fileList) {
    if (!fileList.length) return;
    const fd = new FormData();
    for (const f of fileList) fd.append("files", f);

    const xhr = new XMLHttpRequest();
    const bar = $("upload-bar");
    xhr.open("POST", `/api/files/upload?path=${encodeURIComponent(joinPath())}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) bar.style.width = (e.loaded / e.total) * 100 + "%";
    };
    xhr.onload = () => {
      bar.style.width = "0";
      if (xhr.status === 200) {
        toast(`Uploaded ${fileList.length} file${fileList.length > 1 ? "s" : ""}`);
        load();
      } else toast("Upload failed", true);
    };
    xhr.onerror = () => { bar.style.width = "0"; toast("Upload failed", true); };
    xhr.send(fd);
  }

  // ── Modals ────────────────────────────────────
  function openModal(id) { $(id).classList.add("open"); }
  function closeModals() { document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.remove("open")); }
  document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeModals));
  document.querySelectorAll(".modal-backdrop").forEach((m) =>
    m.addEventListener("click", (e) => { if (e.target === m) closeModals(); }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModals(); });

  function openShare(p) {
    shareTarget = p;
    $("share-file").textContent = p;
    $("share-link").value = "";
    $("share-email").value = "";
    openModal("modal-share");
  }
  $("share-make-link").onclick = async () => {
    try {
      const data = await api("/api/share/link", {
        method: "POST",
        body: JSON.stringify({ path: shareTarget, hours: $("share-hours").value }),
      });
      $("share-link").value = data.url;
      toast(`Link is valid for ${data.hours} hour${data.hours > 1 ? "s" : ""}`);
    } catch (err) { toast(err.message, true); }
  };
  $("share-copy").onclick = async () => {
    const v = $("share-link").value;
    if (!v) return toast("Create a link first", true);
    await navigator.clipboard.writeText(v);
    toast("Link copied");
  };
  $("share-send").onclick = async () => {
    const email = $("share-email").value.trim();
    if (!email) return toast("Enter an email address", true);
    try {
      await api("/api/share/user", {
        method: "POST",
        body: JSON.stringify({ path: shareTarget, email }),
      });
      toast(`Shared with ${email}`);
      $("share-email").value = "";
    } catch (err) { toast(err.message, true); }
  };

  function openRename(p) {
    renameTarget = p;
    $("rename-current").textContent = p;
    $("rename-name").value = p.split("/").pop();
    openModal("modal-rename");
    $("rename-name").focus();
  }
  $("rename-save").onclick = async () => {
    const newName = $("rename-name").value.trim();
    if (!newName) return;
    try {
      await api("/api/files/rename", {
        method: "POST",
        body: JSON.stringify({ path: renameTarget, newName }),
      });
      closeModals();
      toast("Renamed to " + newName);
      load();
    } catch (err) { toast(err.message, true); }
  };

  $("btn-newfolder").onclick = () => {
    if (view !== "drive") { view = "drive"; setNav(); }
    $("folder-where").textContent = "Inside: My Drive" + (path.length ? " › " + path.join(" › ") : "");
    $("folder-name").value = "";
    openModal("modal-folder");
    $("folder-name").focus();
  };
  $("folder-create").onclick = async () => {
    const name = $("folder-name").value.trim();
    if (!name) return;
    try {
      await api("/api/folders", {
        method: "POST",
        body: JSON.stringify({ path: joinPath(), name }),
      });
      closeModals();
      toast("Folder created");
      load();
    } catch (err) { toast(err.message, true); }
  };

  // ── Wiring ────────────────────────────────────
  function setNav() {
    $("nav-drive").classList.toggle("active", view === "drive");
    $("nav-shared").classList.toggle("active", view === "shared");
    const head = $("list-head");
    head.children[1].textContent = view === "shared" ? "From" : "Size";
    head.children[2].textContent = view === "shared" ? "Shared" : "Modified";
    load();
  }
  $("nav-drive").onclick = () => { view = "drive"; setNav(); };
  $("nav-shared").onclick = () => { view = "shared"; setNav(); };

  $("btn-upload").onclick = () => $("file-input").click();
  $("file-input").onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ""; };
  $("filter").oninput = () => (view === "drive" ? renderDrive() : renderShared());

  // Drag & drop
  const content = $("content");
  ["dragenter", "dragover"].forEach((ev) =>
    content.addEventListener(ev, (e) => { e.preventDefault(); content.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach((ev) =>
    content.addEventListener(ev, (e) => { e.preventDefault(); content.classList.remove("dragging"); }));
  content.addEventListener("drop", (e) => {
    if (view !== "drive") return toast("Switch to My Drive to upload", true);
    uploadFiles([...e.dataTransfer.files]);
  });

  // Boot
  api("/api/me").then((u) => {
    $("user-name").textContent = u.name;
    $("avatar").textContent = (u.name || "?").split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();
  }).catch(() => {});
  load();
})();
