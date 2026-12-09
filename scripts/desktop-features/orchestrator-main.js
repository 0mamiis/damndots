/* damndots-orchestrator-main-v2 */
// Codex 26.1029+ builds user turns in the Electron main process. The renderer pushes the selected orchestrator mode,
// the composer that is on screen and the mode it shows (see codexOrchestratorSync); this function adds them to every turn.
// Rule: a turn uses the mode the user sees in the composer. A chat without a saved mode takes the new-chat (draft)
// selection only when it was sent from the new-chat composer; any other chat falls back to the configured default.
function codexOrchHasPriorTurns(conv) {
  try {
    if (!conv || typeof conv !== 'object') return false;
    if (conv.resumeState === 'needs_resume' || conv.resumeState === 'resuming') return true;
    var list = [];
    if (conv.turnHistory && Array.isArray(conv.turnHistory.islands) && conv.turnHistory.entitiesByKey) {
      for (var i = 0; i < conv.turnHistory.islands.length; i++) {
        var isl = conv.turnHistory.islands[i];
        if (i === 0 && isl && isl.olderBoundary && isl.olderBoundary.status && isl.olderBoundary.status !== 'exhausted') return true;
        var ents = isl && isl.entries;
        if (!Array.isArray(ents)) continue;
        for (var j = 0; j < ents.length; j++) {
          var ent = conv.turnHistory.entitiesByKey[ents[j] && ents[j].value];
          if (ent) list.push(ent);
        }
      }
    } else if (Array.isArray(conv.turns)) {
      list = conv.turns;
    }
    for (var k = 0; k < list.length; k++) {
      var t = list[k];
      if (t && (t.turnId != null || t.id != null) && t.status && t.status !== 'inProgress') return true;
    }
    return list.length > 1;
  } catch (e) { return false; }
}
function codexOrchestratorTurn(p, aeon, fallbackEffort, conv) {
  try {
    if (!p || aeon != null || p.toolOutput != null || !p.input || !p.input.length) return p;
    if (p.turnTrigger != null && p.turnTrigger !== 'composer' && p.turnTrigger !== 'goal' && p.turnTrigger !== 'goal_resume' && p.turnTrigger !== 'edit_user_message' && p.turnTrigger !== 'queue') return p;
    var S = globalThis.__dotsOrchState;
    var externalState = false;
    var claimsFile = null;
    if (!S && typeof require === 'function') {
      try {
        var __fs = require('node:fs'), __path = require('node:path'), __os = require('node:os');
        var __dir = __path.join(__os.homedir(), '.codex', 'dots-local-bridge');
        claimsFile = __path.join(__dir, 'orchestrator-claims.json');
        var __raw = JSON.parse(__fs.readFileSync(__path.join(__dir, 'orchestrator-state.json'), 'utf8'));
        if (__raw && typeof __raw === 'object') {
          var __cache = globalThis.__dotsOrchUtilityState || (globalThis.__dotsOrchUtilityState = { fresh: {}, claims: {}, draftClaims: {}, consumedAt: 0 });
          var rawModes = __raw.modes && typeof __raw.modes === 'object' ? __raw.modes : {};
          for (var ck in __cache.claims) {
            if (Object.prototype.hasOwnProperty.call(__cache.claims, ck) && Object.prototype.hasOwnProperty.call(rawModes, ck)) {
              delete __cache.claims[ck];
              if (__cache.draftClaims) delete __cache.draftClaims[ck];
            }
          }
          S = { modes: Object.assign({}, rawModes, __cache.claims), pending: __raw.pending || null, note: __raw.note || '', defaultNote: __raw.defaultNote || '', notes: __raw.notes || null, disabled: __raw.disabled || null, defaultMode: __raw.defaultMode || null, scope: __raw.scope || null, scopeMode: __raw.scopeMode || null, viewScopes: __raw.viewScopes || null, draftTransition: __raw.draftTransition || null, draftTransitions: __raw.draftTransitions || null, fresh: __cache.fresh, claims: __cache.claims, draftClaims: __cache.draftClaims || (__cache.draftClaims = {}), consumedAt: Math.max(__cache.consumedAt || 0, __raw.consumedAt || 0) };
          if (S.pending && Number.isFinite(S.pending.at) && S.pending.at <= S.consumedAt) S.pending = null;
          externalState = true;
        }
      } catch (e) {}
    }
    if (!S || p.threadId == null) return p;
    var has = function (o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); };
    var valid = function (m) { return typeof m === 'string' && (m === 'off' || has(CODEX_ORCH_TEXT, m)); };
    var scopeId = String(p.threadId), mode = null;
    var fresh = S.fresh || (S.fresh = {});
    var claims = S.claims || (S.claims = {});
    var draftClaims = S.draftClaims || (S.draftClaims = {});
    var view = typeof S.scope === 'string' ? S.scope : null;
    var viewScopes = S.viewScopes && typeof S.viewScopes === 'object' ? S.viewScopes : null;
    var known = has(S.modes, scopeId);
    var openInComposer = !!(viewScopes && has(viewScopes, scopeId) && valid(viewScopes[scopeId]));
    var hasPrior = conv ? codexOrchHasPriorTurns(conv) : false;
    var isFreshGoal = p.turnTrigger === 'goal' && !!conv && !hasPrior;
    var dt = S.draftTransitions && typeof S.draftTransitions === 'object' && S.draftTransitions[scopeId] && typeof S.draftTransitions[scopeId] === 'object'
      ? S.draftTransitions[scopeId]
      : (S.draftTransition && typeof S.draftTransition === 'object' && S.draftTransition.scopeId === scopeId ? S.draftTransition : null);
    var fromTransition = !!(dt && valid(dt.mode) && Number.isFinite(dt.at) && Date.now() - dt.at < 180000);
    var inDraftView = !!view && view.indexOf('draft:') === 0;
    var pe = S.pending;
    var freshPending = !!(pe && valid(pe.mode) && Number.isFinite(pe.at) && pe.at > (S.consumedAt || 0) && Date.now() - pe.at < 600000);
    var isFreshLocalConv = !!(conv && !hasPrior && conv.parentThreadId == null && conv.attachedToThreadId == null);
    var hasDraftMode = valid(S.modes['draft:new']);
    var fromFreshConv = isFreshLocalConv && (freshPending || hasDraftMode);
    var triggerAllowsDraft = (p.turnTrigger == null || p.turnTrigger === 'composer' || isFreshGoal) && p.expectedTurnId == null;
    var draftView = triggerAllowsDraft && !hasPrior && !openInComposer && (inDraftView || fromTransition || fromFreshConv);
    var claimed = false;
    var claimedFromDraft = false;
    if (draftView && (!known || fresh[scopeId])) {
      // Sent from the new-chat composer: the chat starts with the mode shown there (a later change in that same view wins).
      mode = inDraftView && valid(S.scopeMode) ? S.scopeMode : fromTransition ? dt.mode : freshPending ? pe.mode : hasDraftMode ? S.modes['draft:new'] : S.defaultMode;
      fresh[scopeId] = true;
      claimedFromDraft = true;
      if (pe && Number.isFinite(pe.at)) { S.consumedAt = Math.max(S.consumedAt || 0, pe.at); S.pending = null; claimed = true; }
    } else {
      if (!draftView && fresh[scopeId]) delete fresh[scopeId];
      if (known) mode = S.modes[scopeId];
      else if (openInComposer) mode = viewScopes[scopeId];
      else mode = view === scopeId && valid(S.scopeMode) ? S.scopeMode : S.defaultMode;
    }
    if (!valid(mode)) mode = 'off';
    if (!known || (draftView && fresh[scopeId])) { S.modes[scopeId] = mode; claims[scopeId] = mode; if (claimedFromDraft) draftClaims[scopeId] = true; claimed = true; } // the picker adopts exactly what was used
    if (externalState && claimed && claimsFile) {
      try {
        var __fs2 = require('node:fs'), __tmp = claimsFile + '.tmp-' + process.pid, __payload = JSON.stringify({ claims: claims, draftClaims: draftClaims, consumedAt: S.consumedAt || 0 });
        if (globalThis.__dotsOrchUtilityState) globalThis.__dotsOrchUtilityState.consumedAt = S.consumedAt || 0;
        __fs2.writeFileSync(__tmp, __payload, { mode: 0o600 });
        try { __fs2.renameSync(__tmp, claimsFile); } catch (re) {
          __fs2.writeFileSync(claimsFile, __payload, { mode: 0o600 });
          try { __fs2.unlinkSync(__tmp); } catch (ue) {}
        }
      } catch (e) {}
    }
    if (mode === 'off' || (Array.isArray(S.disabled) && S.disabled.indexOf(mode) >= 0)) mode = null; // switched off in the Damndots dashboard
    // The subagent model note is stored per chat; a fresh chat sent from the new-chat composer uses the draft selection, like the mode.
    var notes = S.notes || null;
    var defaultNote = typeof S.defaultNote === 'string' ? S.defaultNote : '';
    var fromDraft = !!(draftView || draftClaims[scopeId]);
    var note = notes ? (has(notes, scopeId) ? notes[scopeId] : (fromDraft ? (has(notes, 'draft:new') ? notes['draft:new'] : defaultNote) : defaultNote)) : (S.note || defaultNote);
    var context = Object.assign({}, p.additionalContext);
    var cmEffort = p.collaborationMode && p.collaborationMode.settings ? p.collaborationMode.settings.reasoning_effort : null;
    var effort = cmEffort != null ? cmEffort : p.effort != null ? p.effort : fallbackEffort;
    context.codex_orchestrator = { kind: 'application', value: mode ? CODEX_ORCH_TEXT[mode] + note : effort === 'ultra' ? CODEX_ORCH_OFF_ULTRA + note : CODEX_ORCH_OFF };
    var result = Object.assign({}, p, { additionalContext: context });
    var cm = p.collaborationMode;
    if (cm && cm.settings && /^\[ORKESTRATÖR MODU:/.test(cm.settings.developer_instructions || '')) {
      result.collaborationMode = Object.assign({}, cm, { settings: Object.assign({}, cm.settings, { developer_instructions: null }) });
    }
    return result;
  } catch (error) { return p; }
}

// Goal starts/resumes and queued follow-ups trigger turns inside codex.exe without sending turn/start from Electron.
// Inject the current chat's orchestrator instruction as a developer item right before those RPCs so the latest mode applies.
async function codexOrchestratorInject(client, threadId, trigger, fallbackEffort) {
  try {
    if (!client || typeof client.sendRequest !== 'function' || threadId == null) return;
    var conv = typeof client.getConversation === 'function' ? client.getConversation(threadId) : null;
    if (conv && conv.mode === 'durable') return;
    var effort = fallbackEffort != null ? fallbackEffort : conv && conv.latestReasoningEffort;
    var built = codexOrchestratorTurn({ threadId: threadId, turnTrigger: trigger || 'goal', input: [{ type: 'text', text: '' }] }, null, effort, conv);
    var val = built && built.additionalContext && built.additionalContext.codex_orchestrator && built.additionalContext.codex_orchestrator.value;
    if (!val) return;
    await client.sendRequest('thread/inject_items', {
      threadId: threadId,
      items: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<codex_orchestrator>' + val + '</codex_orchestrator>' }] }]
    });
  } catch (error) {}
}
