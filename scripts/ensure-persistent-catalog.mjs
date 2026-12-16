import { existsSync, readFileSync, writeFileSync, renameSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const DEFAULT_LEVEL = { effort: 'persistent', description: 'Keep working on long-running tasks' };

export function ensurePersistentCatalog(codexHome = join(homedir(), ".codex")) {
  const catPath = join(codexHome, "opencodex-catalog.json");
  if (!existsSync(catPath)) return { changed: false, updated: 0, reason: "missing-catalog" };
  let cat;
  try { cat = JSON.parse(readFileSync(catPath, "utf8")); } catch { return { changed: false, updated: 0, reason: "parse-error" }; }
  if (!Array.isArray(cat?.models)) return { changed: false, updated: 0, reason: "no-models" };
  const template = cat.models.find(m => m?.slug === "gpt-6.3-astra" && m?.model_messages?.persistent_instructions && m?.model_messages?.persistent_turn_budget)
    || cat.models.find(m => m?.model_messages?.persistent_instructions && m?.model_messages?.persistent_turn_budget);
  if (!template) return { changed: false, updated: 0, reason: "no-template" };
  const persistLevel = (template.supported_reasoning_levels || []).find(x => x?.effort === "persistent") || DEFAULT_LEVEL;
  const pi = template.model_messages.persistent_instructions;
  const ptb = template.model_messages.persistent_turn_budget;
  let updated = 0;
  for (const m of cat.models) {
    if (!m || m.slug === "codex-auto-review") continue;
    let modelChanged = false;
    if (!Array.isArray(m.supported_reasoning_levels)) { m.supported_reasoning_levels = []; modelChanged = true; }
    if (!m.supported_reasoning_levels.some(x => x?.effort === "persistent")) {
      m.supported_reasoning_levels.push({ ...persistLevel });
      modelChanged = true;
    }
    if (!m.model_messages || typeof m.model_messages !== "object") { m.model_messages = {}; modelChanged = true; }
    if (!m.model_messages.persistent_instructions) { m.model_messages.persistent_instructions = pi; modelChanged = true; }
    if (!m.model_messages.persistent_turn_budget) { m.model_messages.persistent_turn_budget = structuredClone(ptb); modelChanged = true; }
    if (modelChanged) updated++;
  }
  if (updated > 0) {
    const tmp = `${catPath}.persistent-${Math.random().toString(36).slice(2,8)}-${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(cat, null, 2) + "\n", "utf8");
    renameSync(tmp, catPath);
  }
  return { changed: updated > 0, updated, total: cat.models.length };
}

export function watchPersistentCatalog(codexHome = join(homedir(), ".codex")) {
  const catPath = join(codexHome, "opencodex-catalog.json");
  let lastMtime = 0;
  let debounce = null;
  const check = () => {
    try {
      if (!existsSync(catPath)) return;
      const mtime = statSync(catPath).mtimeMs;
      if (mtime === lastMtime) return;
      const res = ensurePersistentCatalog(codexHome);
      lastMtime = statSync(catPath).mtimeMs;
      if (res.changed) console.log(`[persistent-guard] restored persistent on ${res.updated} models`);
    } catch {}
  };
  check();
  let watcher = null;
  try {
    watcher = watch(codexHome, (_ev, filename) => {
      if (filename && !String(filename).includes("opencodex-catalog")) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(check, 400);
    });
    watcher.on("error", () => {});
  } catch {}
  const timer = setInterval(check, 15000);
  timer.unref();
  return () => {
    if (debounce) clearTimeout(debounce);
    clearInterval(timer);
    try { watcher?.close(); } catch {}
  };
}
