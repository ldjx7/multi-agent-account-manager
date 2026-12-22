import type { MainRuntimeContext, DirectShellConfig, QuotaStatus } from "./main";
import type { ManagerSnapshot, ProviderInfo, ProviderId, GroupWorkflowMode, CueDirectChatRecord, DirectChatTopic, GroupChatRecord, GroupChatMessage, AccountRecord } from "./types";

export function renderGroupRightStage(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot): string {
  const activeGroup = __mainRuntimeContext.resolveEffectiveActiveGroup(state);

  if (!activeGroup) {
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-tile group-stage-icon">${__mainRuntimeContext.ICON_GROUP}</div>
          <div class="placeholder-title">${__mainRuntimeContext.tHtml("创建你的跨服务 AI 群聊")}</div>
          <div class="placeholder-desc">${__mainRuntimeContext.tHtml("支持 Muse / Hark / Cue 网页账号与 OpenAI API / 本地 CLI 混编入群，内置并行、评审流、A2A 接力与独立会话绑定。")}</div>
          <div class="stage-card-actions">
            <button id="stage-create-group-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("+ 创建群聊")}</button>
          </div>
        </div>
      </main>
    `;
  }

  const workflowMode: GroupWorkflowMode = activeGroup.workflowMode ?? "parallel";
  const maxRelayHops = activeGroup.maxRelayHops ?? 2;
  const allowRelayReturn = activeGroup.allowRelayReturn !== false;
  const relayTemplates = activeGroup.relayTemplates ?? [];
  const selectedTplId = __mainRuntimeContext.groupSelectedTemplateIds[activeGroup.id] ?? "";
  if (selectedTplId && !relayTemplates.some((tpl) => tpl.id === selectedTplId)) {
    delete __mainRuntimeContext.groupSelectedTemplateIds[activeGroup.id];
  }
  const activeTplId = __mainRuntimeContext.groupSelectedTemplateIds[activeGroup.id] ?? "";
  const activeTaskCardsCount = (activeGroup.taskCards ?? []).filter((c) => c.status !== "done").length;
  const relayTemplateSelectHtml =
    __mainRuntimeContext.hasProExtensions() && relayTemplates.length > 0
      ? `<select id="group-relay-template-select" class="group-relay-tpl-select" title="${__mainRuntimeContext.tHtml("选择接力模板（发送后自动按序交接）")}">
          <option value="" ${!activeTplId ? "selected" : ""}>${__mainRuntimeContext.tHtml("不用模板")}</option>
          ${relayTemplates
            .map(
              (tpl) =>
                `<option value="${__mainRuntimeContext.escapeHtml(tpl.id)}" ${activeTplId === tpl.id ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(tpl.name)} (${tpl.steps.length})</option>`
            )
            .join("")}
        </select>`
      : "";
  const crossMemberContext = activeGroup.crossMemberContext !== false;
  const draftVal = __mainRuntimeContext.groupDrafts[activeGroup.id] ?? "";
  const activeQuoteId = __mainRuntimeContext.groupReplyToMsgId[activeGroup.id] ?? null;
  const activeQuoteMsg = activeQuoteId
    ? activeGroup.messages.find((m) => m.id === activeQuoteId && Boolean(m.content.trim()))
    : undefined;
  if (activeQuoteId && !activeQuoteMsg) {
    __mainRuntimeContext.groupReplyToMsgId[activeGroup.id] = null;
  }
  const selectedTargets = (__mainRuntimeContext.groupTargets[activeGroup.id] ?? []).filter((t) =>
    activeGroup.members.some((m) => __mainRuntimeContext.sameAccountKey(m, t))
  );
  const memberEntries = activeGroup.members.map((m) => {
    const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
    const isNeedsAuth = activeGroup.messages.some(
      (msg) =>
        msg.status === "needs_auth" && msg.sender && __mainRuntimeContext.sameAccountKey(msg.sender, m)
    );
    const isBusy = activeGroup.messages.some(
      (msg) =>
        (msg.status === "queued" || msg.status === "sending" || msg.status === "streaming") &&
        msg.sender &&
        __mainRuntimeContext.sameAccountKey(msg.sender, m)
    );
    const hasBinding = !meta.isExternal && Boolean(
      (activeGroup.threadBindings ?? []).some((tb) => __mainRuntimeContext.sameAccountKey(tb.member, m))
    );
    return {
      key: m,
      isExternal: meta.isExternal,
      acc: meta.acc,
      ext: meta.ext,
      providerShort: meta.providerShort,
      alias: meta.alias,
      loggedOut: meta.loggedOut,
      warm: meta.warm,
      isNeedsAuth,
      isBusy,
      hasBinding,
    };
  });

  const targetCategories = __mainRuntimeContext.groupByMemberCategory(
    state,
    memberEntries.filter((m) => !m.loggedOut)
  );
  const explicitTargetCats = new Set(
    selectedTargets.map((t) => __mainRuntimeContext.resolveMemberCategory(state, t).id)
  );
  const selectedAutoIds = (__mainRuntimeContext.groupAutoChannels[activeGroup.id] ?? []).filter(
    (catId) =>
      !explicitTargetCats.has(catId) &&
      targetCategories.some((c) => c.id === catId && c.items.length >= 2)
  );
  if ((__mainRuntimeContext.groupAutoChannels[activeGroup.id] ?? []).length !== selectedAutoIds.length) {
    __mainRuntimeContext.groupAutoChannels[activeGroup.id] = selectedAutoIds;
  }
  const selectedAutoChannels = selectedAutoIds
    .map((id) => {
      const cat = targetCategories.find((c) => c.id === id);
      return cat ? { id: cat.id, label: cat.label } : null;
    })
    .filter((x): x is { id: string; label: string } => Boolean(x));

  const groupAliasCounts = new Map<string, number>();
  for (const m of memberEntries) {
    const k = m.alias.trim().toLowerCase();
    groupAliasCounts.set(k, (groupAliasCounts.get(k) ?? 0) + 1);
  }
  const memberAliases = Array.from(
    new Set(
      memberEntries.flatMap((m) => {
        const tag = __mainRuntimeContext.memberProviderTag(m.key.providerId);
        const shortId = m.key.uuid.slice(0, 6);
        const variants = [
          `${m.alias}(${tag})`,
          `${tag}:${m.alias}`,
          m.alias,
        ];
        if (m.providerShort && m.providerShort !== tag) {
          variants.unshift(`${m.alias}(${m.providerShort})`);
        }
        if (shortId) {
          variants.unshift(`${m.alias}(${tag}#${shortId})`, `${m.alias}#${shortId}`);
        }
        return variants;
      })
    )
  );
  const composerMembers = memberEntries.map((m) => ({
    key: m.key,
    alias: m.alias,
    providerShort: __mainRuntimeContext.memberProviderTag(m.key.providerId),
    categoryId: __mainRuntimeContext.resolveMemberCategory(state, m.key).id,
  }));
  const targetHint = __mainRuntimeContext.formatComposerHintText(
    draftVal,
    selectedTargets,
    composerMembers,
    workflowMode,
    maxRelayHops,
    selectedAutoChannels
  );
  const knowledgeCount =
    (activeGroup.sharedContext?.trim() ? 1 : 0) +
    (activeGroup.sharedSkills ?? []).filter((s) => s.enabled).length;
  const canPinRound = Boolean(__mainRuntimeContext.getLatestRoundCompletedReplies(state, activeGroup));

  const groupQ = __mainRuntimeContext.groupSearchQuery.trim().toLowerCase();
  const page = __mainRuntimeContext.chatPage(state, `group:${activeGroup.id}`, activeGroup.messages, groupQ);
  const msgsHtml = __mainRuntimeContext.renderGroupMessagesHtml(__mainRuntimeContext, state, activeGroup, memberAliases, page);

  const isMobile = __mainRuntimeContext.isMobilePlatform(state.platform);
  const selectedTargetLabel =
    selectedTargets.length === 0 && selectedAutoChannels.length === 0
      ? __mainRuntimeContext.t("全体成员")
      : selectedTargets.length + selectedAutoChannels.length === 1
        ? selectedTargets[0]
          ? `@${__mainRuntimeContext.resolveMemberMeta(state, selectedTargets[0]).alias}`
          : __mainRuntimeContext.t("{0}(自动)", selectedAutoChannels[0].label)
        : __mainRuntimeContext.t("已选 {0} 项", selectedTargets.length + selectedAutoChannels.length);
  const desktopTargetChipsHtml = targetCategories
    .map((cat) => {
      const allCatSelected =
        cat.items.length > 0 &&
        cat.items.every((m) => selectedTargets.some((t) => __mainRuntimeContext.sameAccountKey(t, m.key)));
      const isAutoActive = selectedAutoIds.includes(cat.id);
      const autoBtnHtml =
        cat.items.length >= 2
          ? `<button class="group-target-chip target-auto-chip ${isAutoActive ? "active" : ""}" data-group-target-auto="${__mainRuntimeContext.escapeHtml(cat.id)}" type="button">${__mainRuntimeContext.tHtml("自动")}</button>`
          : "";
      return `
        <div class="target-category-group">
          <button class="target-category-badge ${allCatSelected || isAutoActive ? "active" : ""}" data-group-target-cat="${__mainRuntimeContext.escapeHtml(cat.id)}" title="${__mainRuntimeContext.escapeHtml(cat.label)}" type="button">${__mainRuntimeContext.renderCategoryIcon(state, cat)}</button>
          <div class="target-category-items">
            ${autoBtnHtml}
            ${cat.items
              .map((m) => {
                const selectedIdx = selectedTargets.findIndex((t) => __mainRuntimeContext.sameAccountKey(t, m.key));
                const activeTarget = selectedIdx >= 0;
                const orderPrefix = workflowMode === "review" && activeTarget ? `${selectedIdx + 1}·` : "";
                return `<button class="group-target-chip ${activeTarget ? "active" : ""}" data-group-target-provider="${__mainRuntimeContext.escapeHtml(m.key.providerId)}" data-group-target-uuid="${__mainRuntimeContext.escapeHtml(m.key.uuid)}" type="button">${orderPrefix}@${__mainRuntimeContext.escapeHtml(m.alias)}</button>`;
              })
              .join("")}
          </div>
        </div>
      `;
    })
    .join("");

  const desktopGroupImChannels = (state.settings.imChannels ?? []).filter(
    (c) => c.enabled && c.targetKind === "group" && c.targetGroupId === activeGroup.id
  );
  const desktopImBadgesHtml = desktopGroupImChannels
    .map((ch) => {
      const lbl = ch.kind === "wechat_ilink" ? __mainRuntimeContext.t("微信 · 已接入") : __mainRuntimeContext.t("QQ · 已接入");
      return `<button class="im-group-badge-btn" data-open-im-settings="1" type="button" title="${__mainRuntimeContext.escapeHtml(ch.name)}">${__mainRuntimeContext.escapeHtml(lbl)}</button>`;
    })
    .join("");
  const desktopHeaderHtml = `
    <div class="group-chat-header wx-group-header" data-wx-drag="1">
      <div class="group-header-main" data-wx-drag="1">
        <div class="group-header-title-row" data-wx-drag="1">
          ${__mainRuntimeContext.renderDesktopPaneToggleGroup()}
          <h2 class="group-chat-title">${__mainRuntimeContext.escapeHtml(activeGroup.name)}</h2>
          <span class="wx-group-count-txt">(${activeGroup.members.length})</span>
          ${desktopImBadgesHtml}
        </div>
      </div>
      <div class="group-header-actions wx-group-hdr-ops">
        <button id="group-search-toggle-btn" class="wx-hdr-btn icon-only ${__mainRuntimeContext.groupSearchOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("搜索群聊消息")}">${__mainRuntimeContext.ICON_SEARCH}</button>
        <button id="group-knowledge-btn" class="wx-hdr-btn ${knowledgeCount > 0 ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("共享上下文与技能")}">${__mainRuntimeContext.tHtml("知识库{0}", knowledgeCount > 0 ? ` (${knowledgeCount})` : "")}</button>
      </div>
    </div>
  `;

  const commanderMember =
    (activeGroup.commander &&
      activeGroup.members.find((m) => __mainRuntimeContext.sameAccountKey(m, activeGroup.commander!))) ??
    activeGroup.members[0] ??
    null;
  const commanderMetas = activeGroup.members.map((m) => ({
    member: m,
    meta: __mainRuntimeContext.resolveMemberMeta(state, m),
  }));
  const commanderLabelCounts = new Map<string, number>();
  for (const { meta } of commanderMetas) {
    const labelKey = `${meta.providerShort}::${meta.alias}`;
    commanderLabelCounts.set(labelKey, (commanderLabelCounts.get(labelKey) ?? 0) + 1);
  }
  const commanderSelectHtml =
    workflowMode === "commander" && activeGroup.members.length > 0
      ? `<select id="group-commander-select" class="workflow-commander-select" title="${__mainRuntimeContext.tHtml("指定群聊指挥官")}">
          ${commanderMetas
            .map(({ member: m, meta }) => {
              const val = `${m.providerId}::${m.uuid}`;
              const selected = commanderMember ? __mainRuntimeContext.sameAccountKey(m, commanderMember) : false;
              const labelKey = `${meta.providerShort}::${meta.alias}`;
              const hasDuplicate = (commanderLabelCounts.get(labelKey) ?? 0) > 1;
              const label = hasDuplicate
                ? `[${meta.providerShort}] ${meta.alias} (${m.uuid.slice(0, 6)})`
                : `[${meta.providerShort}] ${meta.alias}`;
              return `<option value="${__mainRuntimeContext.escapeHtml(val)}" ${selected ? "selected" : ""}>${__mainRuntimeContext.tHtml("指挥官：{0}", __mainRuntimeContext.escapeHtml(label))}</option>`;
            })
            .join("")}
        </select>`
      : "";

  const harkWorkflowHint =
    workflowMode === "commander" && commanderMember?.providerId === "hark"
      ? __mainRuntimeContext.t("提示：Hark 对多角色/指挥指令较敏感，偶发拒答；建议优先选 Muse / Cue / API 做指挥官，如遇拒答可点「新话题」或切换指挥官。")
      : workflowMode === "a2a_relay" && activeGroup.members.some((m) => m.providerId === "hark")
        ? __mainRuntimeContext.t("提示：当前群含 Hark 成员，接力模式已自动跳过向 Hark 注入接力指令以避免拒答（Hark 仍可作为终点回复）。")
        : "";
  const harkWorkflowHintHtml = harkWorkflowHint
    ? `<div class="workflow-hark-hint">${__mainRuntimeContext.escapeHtml(harkWorkflowHint)}</div>`
    : "";

  const mobileHeaderHtml = `
    <div class="group-chat-header wx-mob-group-header">
      <div class="wx-mob-group-top-row">
        <div class="wx-mob-group-left">
          <button id="mobile-group-back-btn" class="ghost-icon-btn mobile-chat-back-btn" type="button" title="${__mainRuntimeContext.tHtml("返回消息列表")}">←</button>
          <h2 class="group-chat-title wx-mob-group-title">${__mainRuntimeContext.escapeHtml(activeGroup.name)}</h2>
          <span class="wx-group-count-txt">(${activeGroup.members.length})</span>
        </div>
        <div class="wx-mob-group-right">
          <button id="group-search-toggle-btn" class="wx-hdr-btn icon-only ${__mainRuntimeContext.groupSearchOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("搜索群聊消息")}">${__mainRuntimeContext.ICON_SEARCH}</button>
          <button id="mobile-group-tools-toggle-btn" class="wx-hdr-btn icon-only ${__mainRuntimeContext.mobileGroupToolsOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("群成员与工具")}">${__mainRuntimeContext.ICON_MORE_DOTS}</button>
        </div>
      </div>
      ${
        __mainRuntimeContext.mobileGroupToolsOpen
          ? `
        <div class="wx-mob-group-tools-drawer">
          <div class="group-member-bar">
            ${__mainRuntimeContext.groupByMemberCategory(state, memberEntries)
              .map(
                (cat) => `
                  <div class="member-category-group">
                    <span class="member-category-badge" title="${__mainRuntimeContext.escapeHtml(cat.label)}" aria-label="${__mainRuntimeContext.escapeHtml(cat.label)}">${__mainRuntimeContext.renderCategoryIcon(state, cat)}</span>
                    ${cat.items
                      .map((m) => {
                        const chipAttrs = m.isExternal
                          ? `data-open-ext-agent-id="${__mainRuntimeContext.escapeHtml(m.key.uuid)}"`
                          : `data-jump-provider="${__mainRuntimeContext.escapeHtml(m.key.providerId)}" data-jump-uuid="${__mainRuntimeContext.escapeHtml(m.key.uuid)}"`;
                        const chipTitle = m.isExternal
                          ? __mainRuntimeContext.t("点击编辑「{0}」直连配置", __mainRuntimeContext.escapeHtml(m.alias))
                          : m.hasBinding
                            ? __mainRuntimeContext.t("已绑定群专属会话 · 点击进入「{0}」({1}) 页面", __mainRuntimeContext.escapeHtml(m.alias), __mainRuntimeContext.escapeHtml(cat.label))
                            : __mainRuntimeContext.t("点击进入「{0}」({1}) 原生会话页", __mainRuntimeContext.escapeHtml(m.alias), __mainRuntimeContext.escapeHtml(cat.label));
                        return `
                          <button
                            class="group-member-chip ${m.isNeedsAuth ? "warn" : m.isBusy ? "busy" : m.loggedOut ? "offline" : m.warm ? "warm" : ""}"
                            ${chipAttrs}
                            title="${chipTitle}"
                            type="button"
                          >
                            <span class="group-chip-dot"></span>
                            <span class="group-chip-name">${__mainRuntimeContext.escapeHtml(m.alias)}</span>
                            ${m.hasBinding ? `<span class="group-chip-provider">${__mainRuntimeContext.tHtml("会话")}</span>` : ""}
                          </button>
                        `;
                      })
                      .join("")}
                  </div>
                `
              )
              .join("")}
          </div>
          <div class="group-header-actions wx-mob-group-ops">
            ${
              __mainRuntimeContext.newTopicConfirmGroupId === activeGroup.id
                ? `
                  <div class="new-topic-confirm">
                    <span class="new-topic-confirm-label">${__mainRuntimeContext.tHtml("开启新话题：")}</span>
                    <button id="group-new-topic-keep-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("保留共享上下文")}</button>
                    <button id="group-new-topic-clean-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("全部清空")}</button>
                    <button id="group-new-topic-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("取消")}</button>
                  </div>
                `
                : `
                  <button id="group-new-topic-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("新话题")}</button>
                  ${canPinRound ? `<button id="group-pin-round-btn" class="btn knowledge-btn" type="button">${__mainRuntimeContext.ICON_PIN}<span>${__mainRuntimeContext.tHtml("沉淀结论")}</span></button>` : ""}
                  <button id="group-knowledge-btn" class="btn knowledge-btn" type="button">${__mainRuntimeContext.tHtml("知识库{0}", knowledgeCount > 0 ? `<span class="count-badge">${knowledgeCount}</span>` : "")}</button>
                  <button id="group-edit-members-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("编辑成员")}</button>
                  <button id="group-export-md-btn" class="btn" type="button" ${activeGroup.messages.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("导出")}</button>
                  <button id="group-clear-msgs-btn" class="btn" type="button" ${activeGroup.messages.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空")}</button>
                `
            }
          </div>
        </div>
      `
          : ""
      }
    </div>
  `;

  return `
    <main class="group-chat-stage">
      ${isMobile ? mobileHeaderHtml : desktopHeaderHtml}
      ${
        __mainRuntimeContext.groupSearchOpen
          ? `<div class="chat-search-bar">
              <input id="group-search-input" class="chat-search-input" placeholder="${__mainRuntimeContext.tHtml("搜索当前群聊消息内容或成员名称…")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.groupSearchQuery)}" />
              ${groupQ ? `<span class="chat-search-count">${__mainRuntimeContext.tHtml("匹配 {0} / {1}", page.visible, page.total)}</span>` : ""}
              <button id="group-search-clear-btn" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
            </div>`
          : ""
      }
      <div class="group-messages" data-chat-scroll-key="group:${__mainRuntimeContext.escapeHtml(activeGroup.id)}">${msgsHtml}</div>
      <div class="group-composer ${!isMobile ? "wx-group-composer" : ""}">
        <div id="group-live-status-slot">${__mainRuntimeContext.renderGroupLiveStatusSlotHtml(state, activeGroup)}</div>
        ${
          !isMobile
            ? `
          <div class="wx-composer-toolbar">
            <div class="wx-toolbar-left">
              <div class="workflow-mode-group compact">
                <button class="workflow-mode-btn ${workflowMode === "parallel" ? "active" : ""}" data-workflow-mode="parallel" type="button">${__mainRuntimeContext.tHtml("并行")}</button>
                <button class="workflow-mode-btn ${workflowMode === "review" ? "active" : ""}" data-workflow-mode="review" type="button">${__mainRuntimeContext.tHtml("评审")}</button>
                <button class="workflow-mode-btn ${workflowMode === "a2a_relay" ? "active" : ""}" data-workflow-mode="a2a_relay" type="button">${__mainRuntimeContext.tHtml("接力")}</button>
                <button class="workflow-mode-btn ${workflowMode === "commander" ? "active" : ""}" data-workflow-mode="commander" type="button">${__mainRuntimeContext.tHtml("指挥官")}</button>
              </div>
              ${commanderSelectHtml}
              ${
                workflowMode === "a2a_relay" || workflowMode === "commander"
                  ? `<div class="workflow-hops-group compact">
                      <button class="workflow-hop-btn ${maxRelayHops === 2 ? "active" : ""}" data-relay-hops="2" type="button">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("2轮") : __mainRuntimeContext.tHtml("2跳")}</button>
                      <button class="workflow-hop-btn ${maxRelayHops === 5 ? "active" : ""}" data-relay-hops="5" type="button">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("5轮") : __mainRuntimeContext.tHtml("5跳")}</button>
                      <button class="workflow-hop-btn ${maxRelayHops === 8 ? "active" : ""}" data-relay-hops="8" type="button">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("8轮") : __mainRuntimeContext.tHtml("8跳")}</button>
                      <input id="group-max-hops-input" class="group-hops-input" type="number" min="1" max="15" value="${maxRelayHops}" title="${__mainRuntimeContext.tHtml("自定义上限 (1~15)")}" aria-label="${__mainRuntimeContext.tHtml("接力上限")}" />
                    </div>`
                  : ""
              }
              ${
                workflowMode === "a2a_relay"
                  ? `<button class="wx-toolbar-chip ${allowRelayReturn ? "active" : ""}" data-toggle-relay-return="1" type="button" title="${__mainRuntimeContext.tHtml("允许下游 @ 前序成员退回修改")}">${__mainRuntimeContext.tHtml("允许退回")}</button>`
                  : ""
              }
              <span class="wx-toolbar-stop-wrap">${__mainRuntimeContext.renderGroupStopButtonHtml(activeGroup)}</span>
              ${relayTemplateSelectHtml}
              <button id="wx-group-target-popover-btn" class="wx-toolbar-chip ${selectedTargets.length > 0 || selectedAutoChannels.length > 0 || __mainRuntimeContext.groupTargetPopoverOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("指定接收成员（输入 @ 也可快捷点名）")}">@ ${__mainRuntimeContext.escapeHtml(selectedTargetLabel)}</button>
              <button class="wx-toolbar-chip ${crossMemberContext ? "active" : ""}" data-toggle-cross-ctx="1" type="button" title="${__mainRuntimeContext.tHtml("开启后成员可互看未读回复；盲测对比时可关闭")}">${__mainRuntimeContext.tHtml("成员互看")}</button>
            </div>
            <div class="wx-toolbar-right">
              ${
                __mainRuntimeContext.newTopicConfirmGroupId === activeGroup.id
                  ? `<div class="new-topic-confirm compact">
                      <button id="group-new-topic-keep-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("保留上下文")}</button>
                      <button id="group-new-topic-clean-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("全清空")}</button>
                      <button id="group-new-topic-cancel-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("取消")}</button>
                    </div>`
                  : `${__mainRuntimeContext.hasProExtensions() ? `<button id="group-open-tasks-drawer-btn" class="wx-toolbar-chip ${__mainRuntimeContext.desktopDrawerOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("查看任务卡、交付物与接力进度")}">${__mainRuntimeContext.tHtml("任务卡")}${activeTaskCardsCount > 0 ? ` (${activeTaskCardsCount})` : ""}</button>` : ""}
                     <button id="group-new-topic-btn" class="wx-toolbar-chip" type="button" title="${__mainRuntimeContext.tHtml("清空记录并让网页成员新开对话")}">${__mainRuntimeContext.tHtml("新话题")}</button>
                     ${canPinRound ? `<button id="group-pin-round-btn" class="wx-toolbar-chip" type="button" title="${__mainRuntimeContext.tHtml("沉淀最近一轮结论至共享上下文")}">${__mainRuntimeContext.ICON_PIN}<span>${__mainRuntimeContext.tHtml("沉淀结论")}</span></button>` : ""}`
              }
            </div>
          </div>
          ${harkWorkflowHintHtml}
          ${
            __mainRuntimeContext.groupTargetPopoverOpen
              ? `<div class="wx-target-popover">
                  <div class="wx-target-popover-head">
                    <span>${__mainRuntimeContext.escapeHtml(targetHint)}</span>
                    <button id="wx-target-popover-close" class="wx-drawer-close" type="button">×</button>
                  </div>
                  <div class="group-target-chips grouped">
                    <button class="group-target-chip ${selectedTargets.length === 0 && selectedAutoIds.length === 0 ? "active" : ""}" data-group-target="all" type="button">${__mainRuntimeContext.tHtml("全体成员")}</button>
                    ${desktopTargetChipsHtml}
                  </div>
                </div>`
              : ""
          }
          `
            : `
        <div class="group-workflow-bar">
          <div class="workflow-mode-group">
            <span class="workflow-label">${__mainRuntimeContext.tHtml("模式")}</span>
            <button class="workflow-mode-btn ${workflowMode === "parallel" ? "active" : ""}" data-workflow-mode="parallel" type="button">${__mainRuntimeContext.tHtml("并行")}</button>
            <button class="workflow-mode-btn ${workflowMode === "review" ? "active" : ""}" data-workflow-mode="review" type="button">${__mainRuntimeContext.tHtml("评审流")}</button>
            <button class="workflow-mode-btn ${workflowMode === "a2a_relay" ? "active" : ""}" data-workflow-mode="a2a_relay" type="button">${__mainRuntimeContext.tHtml("A2A接力")}</button>
            <button class="workflow-mode-btn ${workflowMode === "commander" ? "active" : ""}" data-workflow-mode="commander" type="button">${__mainRuntimeContext.tHtml("指挥官")}</button>
          </div>
          ${commanderSelectHtml}
          ${workflowMode === "a2a_relay" || workflowMode === "commander" ? `
            <div class="workflow-hops-group">
              <span class="workflow-label">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("轮次上限") : __mainRuntimeContext.tHtml("接力上限")}</span>
              <button class="workflow-hop-btn ${maxRelayHops === 2 ? "active" : ""}" data-relay-hops="2" type="button">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("2轮") : __mainRuntimeContext.tHtml("2跳")}</button>
              <button class="workflow-hop-btn ${maxRelayHops === 5 ? "active" : ""}" data-relay-hops="5" type="button">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("5轮") : __mainRuntimeContext.tHtml("5跳")}</button>
              <button class="workflow-hop-btn ${maxRelayHops === 8 ? "active" : ""}" data-relay-hops="8" type="button">${workflowMode === "commander" ? __mainRuntimeContext.tHtml("8轮") : __mainRuntimeContext.tHtml("8跳")}</button>
              <input id="group-max-hops-input" class="group-hops-input" type="number" min="1" max="15" value="${maxRelayHops}" aria-label="${__mainRuntimeContext.tHtml("接力上限")}" />
            </div>
          ` : ""}
          ${
            workflowMode === "a2a_relay"
              ? `<button class="workflow-mode-btn ${allowRelayReturn ? "active" : ""}" data-toggle-relay-return="1" type="button">${__mainRuntimeContext.tHtml("允许退回")}</button>`
              : ""
          }
          <span class="wx-toolbar-stop-wrap">${__mainRuntimeContext.renderGroupStopButtonHtml(activeGroup)}</span>
          ${relayTemplateSelectHtml}
          <button class="workflow-mode-btn ${crossMemberContext ? "active" : ""}" data-toggle-cross-ctx="1" type="button" title="${__mainRuntimeContext.tHtml("开启后成员可互看未读回复；盲测对比时可关闭")}">${__mainRuntimeContext.tHtml("成员互看")}</button>
        </div>
        ${harkWorkflowHintHtml}
        <div class="group-target-chips grouped">
          <button class="group-target-chip ${selectedTargets.length === 0 && selectedAutoIds.length === 0 ? "active" : ""}" data-group-target="all" type="button">${__mainRuntimeContext.tHtml("全体成员")}</button>
          ${targetCategories
            .map((cat) => {
              const allCatSelected =
                cat.items.length > 0 &&
                cat.items.every((m) => selectedTargets.some((t) => __mainRuntimeContext.sameAccountKey(t, m.key)));
              const isAutoActive = selectedAutoIds.includes(cat.id);
              const autoBtnHtml =
                cat.items.length >= 2
                  ? `<button
                      class="group-target-chip target-auto-chip ${isAutoActive ? "active" : ""}"
                      data-group-target-auto="${__mainRuntimeContext.escapeHtml(cat.id)}"
                      title="${__mainRuntimeContext.tHtml("{0} 按剩余额度自动轮换选号（与该类具体 @ 互斥）", __mainRuntimeContext.escapeHtml(cat.label))}"
                      type="button"
                    >${__mainRuntimeContext.tHtml("自动")}</button>`
                  : "";
              return `
                <div class="target-category-group">
                  <button
                    class="target-category-badge ${allCatSelected || isAutoActive ? "active" : ""}"
                    data-group-target-cat="${__mainRuntimeContext.escapeHtml(cat.id)}"
                    title="${__mainRuntimeContext.tHtml("{0} · 点击全选或取消该类全部成员", __mainRuntimeContext.escapeHtml(cat.label))}"
                    aria-label="${__mainRuntimeContext.escapeHtml(cat.label)}"
                    type="button"
                  >${__mainRuntimeContext.renderCategoryIcon(state, cat)}</button>
                  <div class="target-category-items">
                    ${autoBtnHtml}
                    ${cat.items
                      .map((m) => {
                        const selectedIdx = selectedTargets.findIndex((t) =>
                          __mainRuntimeContext.sameAccountKey(t, m.key)
                        );
                        const activeTarget = selectedIdx >= 0;
                        const orderPrefix =
                          workflowMode === "review" && activeTarget
                            ? `${selectedIdx + 1}·`
                            : "";
                        return `
                          <button
                            class="group-target-chip ${activeTarget ? "active" : ""}"
                            data-group-target-provider="${__mainRuntimeContext.escapeHtml(m.key.providerId)}"
                            data-group-target-uuid="${__mainRuntimeContext.escapeHtml(m.key.uuid)}"
                            type="button"
                          >${orderPrefix}@${__mainRuntimeContext.escapeHtml(m.alias)}</button>
                        `;
                      })
                      .join("")}
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
        <div id="group-target-hint" class="group-composer-hint">${__mainRuntimeContext.escapeHtml(targetHint)}</div>
        `
        }
        <div class="group-input-wrap">
          <div id="group-mention-menu" class="group-mention-menu" hidden></div>
          <div id="group-slash-menu" class="group-mention-menu slash-menu" hidden></div>
          <input id="group-file-input" type="file" multiple hidden />
          <div class="group-input-row">
            <button id="group-attach-btn" class="btn direct-attach-btn" type="button" title="${__mainRuntimeContext.tHtml(__mainRuntimeContext.isMobilePlatform(state.platform) ? "附加图片或文件（单次最多 6 个，单文件 ≤ 50MB）" : "附加图片或文件（≤ 50MB 直接上传，> 50MB 自动按本地路径引用；最多 6 个）")}" ${__mainRuntimeContext.groupSending ? "disabled" : ""}>+</button>
            <button id="group-template-btn" class="btn direct-attach-btn" type="button" title="${__mainRuntimeContext.tHtml("Prompt 快捷指令模板（输入 / 呼出）")}">${__mainRuntimeContext.ICON_TEMPLATE}</button>
            <button id="group-note-btn" class="btn direct-attach-btn" type="button" title="${__mainRuntimeContext.tHtml("从笔记本引用内容")}">${__mainRuntimeContext.ICON_NOTEBOOK_SM}</button>
            ${!__mainRuntimeContext.isMobilePlatform(state.platform) ? `<button class="btn direct-attach-btn" data-insert-workflow-prompt="group" type="button" title="${__mainRuntimeContext.tHtml("让群内 AI 生成可导入创意工作台的工作流")}">✨</button>` : ""}
            <div class="composer-input-box">
              ${
                activeQuoteMsg
                  ? `<div class="group-quote-bar">
                      <span class="group-quote-bar-text">${__mainRuntimeContext.tHtml("引用")} <strong>${__mainRuntimeContext.escapeHtml(activeQuoteMsg.role === "user" ? __mainRuntimeContext.t("我") : __mainRuntimeContext.resolveGroupMessageSenderName(state, activeQuoteMsg))}</strong>：${__mainRuntimeContext.escapeHtml(activeQuoteMsg.content.replace(/\s+/g, " ").trim().slice(0, 120))}</span>
                      <button id="group-quote-clear-btn" class="group-quote-clear" type="button" title="${__mainRuntimeContext.tHtml("取消引用")}" aria-label="${__mainRuntimeContext.tHtml("取消引用")}">×</button>
                    </div>`
                  : ""
              }
              ${__mainRuntimeContext.renderComposerAttachTray(__mainRuntimeContext.groupAttachedFiles[activeGroup.id] ?? [], "data-remove-group-attach-idx")}
              <textarea
                id="group-chat-input"
                class="group-chat-input"
                rows="1"
                placeholder="${__mainRuntimeContext.isMobilePlatform(state.platform) ? __mainRuntimeContext.t("输入消息，@ 点名…") : __mainRuntimeContext.t("输入消息，输入 @ 可点名成员，输入 / 可调出提示词模板（Enter 发送，Shift+Enter 换行）")}"
              >${__mainRuntimeContext.escapeHtml(draftVal)}</textarea>
            </div>
            <button id="group-send-btn" class="btn primary group-send-btn" type="button" ${__mainRuntimeContext.groupSending ? "disabled" : ""}>${__mainRuntimeContext.groupSending ? __mainRuntimeContext.t("发送中…") : __mainRuntimeContext.t("发送")}</button>
          </div>
        </div>
      </div>
    </main>
  `;
}

export function renderDesktopDetailDrawer(__mainRuntimeContext: MainRuntimeContext,
  state: ManagerSnapshot,
  _provider: ProviderInfo,
  isGroupsView: boolean
): string {
  const closeHeader = `
    <div class="wx-drawer-header">
      <span>${__mainRuntimeContext.tHtml("详情信息")}</span>
      <button id="desktop-drawer-close-btn" class="wx-drawer-close" title="${__mainRuntimeContext.tHtml("收起详情")}" type="button">×</button>
    </div>
  `;

  if (isGroupsView) {
    const group =
      state.groupChats.find((g) => g.id === state.activeGroupId) ??
      state.groupChats[0] ??
      null;
    if (!group) return "";
    const modeLabel =
      group.workflowMode === "commander"
        ? __mainRuntimeContext.t("指挥官派活")
        : group.workflowMode === "review"
          ? __mainRuntimeContext.t("串行交叉评审")
          : group.workflowMode === "a2a_relay"
            ? __mainRuntimeContext.t("接力协同 (A2A)")
            : __mainRuntimeContext.t("并行广播");
    const cards = group.taskCards ?? [];
    const activeCardCount = cards.filter((c) => c.status !== "done").length;
    const filteredCards =
      __mainRuntimeContext.groupTaskFilter === "all" ? cards : cards.filter((c) => c.status === __mainRuntimeContext.groupTaskFilter);
    const memberOwnerOpts = group.members
      .map((m) => {
        const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
        const val = `${m.providerId}::${m.uuid}`;
        return `<option value="${__mainRuntimeContext.escapeHtml(val)}" ${__mainRuntimeContext.drawerTaskOwnerDraft === val ? "selected" : ""}>${__mainRuntimeContext.escapeHtml(meta.alias)} (${__mainRuntimeContext.escapeHtml(meta.providerShort)})</option>`;
      })
      .join("");
    const taskCardsHtml = filteredCards
      .slice()
      .reverse()
      .map((card) => {
        const delivHtml = (card.deliverables ?? []).length > 0
          ? `<div class="wx-task-deliverables">${(card.deliverables ?? [])
              .map(
                (d) =>
                  `<button class="wx-deliv-pill" data-copy-deliverable="${__mainRuntimeContext.escapeHtml(d.pathOrUrl)}" title="${__mainRuntimeContext.escapeHtml(`${d.pathOrUrl}（点击复制路径/链接）`)}" type="button">${d.kind === "image" ? "🖼" : d.kind === "url" ? "🔗" : "📄"} ${__mainRuntimeContext.escapeHtml(d.label || d.pathOrUrl)}</button>`
              )
              .join("")}</div>`
          : "";
        return `
          <div class="wx-task-card status-${__mainRuntimeContext.escapeHtml(card.status)}">
            <div class="wx-task-card-head">
              <span class="wx-task-card-title" title="${__mainRuntimeContext.escapeHtml(card.title)}">${__mainRuntimeContext.escapeHtml(card.title)}</span>
              <select class="wx-task-status-select" data-task-card-status-id="${__mainRuntimeContext.escapeHtml(card.id)}" aria-label="${__mainRuntimeContext.tHtml("任务卡状态")}">
                <option value="todo" ${card.status === "todo" ? "selected" : ""}>${__mainRuntimeContext.tHtml("待开始")}</option>
                <option value="in_progress" ${card.status === "in_progress" ? "selected" : ""}>${__mainRuntimeContext.tHtml("进行中")}</option>
                <option value="blocked" ${card.status === "blocked" ? "selected" : ""}>${__mainRuntimeContext.tHtml("卡住")}</option>
                <option value="done" ${card.status === "done" ? "selected" : ""}>${__mainRuntimeContext.tHtml("已完成")}</option>
              </select>
            </div>
            <div class="wx-task-card-meta">
              <span>${__mainRuntimeContext.escapeHtml(card.currentOwnerName || __mainRuntimeContext.t("未指派"))}</span>
              ${card.stepLabel ? `<span>· ${__mainRuntimeContext.escapeHtml(card.stepLabel)}</span>` : ""}
              ${card.hopCount > 0 ? `<span>· ${__mainRuntimeContext.tHtml("{0}跳", card.hopCount)}</span>` : ""}
            </div>
            ${card.lastError ? `<div class="wx-task-card-err">${__mainRuntimeContext.escapeHtml(card.lastError)}</div>` : ""}
            ${delivHtml}
            <div class="wx-task-card-ops">
              ${card.rootUserMsgId ? `<button class="mini-btn" data-save-task-template-id="${__mainRuntimeContext.escapeHtml(card.id)}" type="button" title="${__mainRuntimeContext.tHtml("将该任务接力链路保存为模板")}">${__mainRuntimeContext.tHtml("存为模板")}</button>` : ""}
              <button class="mini-btn danger-text" data-delete-task-card-id="${__mainRuntimeContext.escapeHtml(card.id)}" type="button">${__mainRuntimeContext.tHtml("删除")}</button>
            </div>
          </div>
        `;
      })
      .join("");
    return `
      <aside class="wx-detail-drawer">
        ${closeHeader}
        <div class="wx-drawer-body">
          <div class="wx-drawer-card">
            <div class="wx-drawer-title-row">
              <span class="wx-drawer-name">${__mainRuntimeContext.escapeHtml(group.name)}</span>
              <span class="wx-brand-tag group">${__mainRuntimeContext.escapeHtml(modeLabel)}</span>
            </div>
            <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("成员数量")}</span><strong>${__mainRuntimeContext.tHtml("{0} 个", group.members.length)}</strong></div>
            ${__mainRuntimeContext.hasProExtensions() ? `<div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("进行中任务")}</span><strong>${__mainRuntimeContext.tHtml("{0} / {1}", activeCardCount, cards.length)}</strong></div>` : ""}
            <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("共享技能")}</span><strong>${__mainRuntimeContext.tHtml("{0} 启用", group.sharedSkills.filter((s) => s.enabled).length)}</strong></div>
          </div>
          ${__mainRuntimeContext.hasProExtensions() ? `
          <div class="wx-drawer-section-head">
            <span class="wx-drawer-section-title" style="margin:0;">${__mainRuntimeContext.tHtml("任务卡 ({0})", cards.length)}</span>
            <button id="drawer-task-new-toggle-btn" class="mini-btn primary-text" type="button">${__mainRuntimeContext.drawerTaskFormOpen ? __mainRuntimeContext.tHtml("收起") : __mainRuntimeContext.tHtml("+ 新建")}</button>
          </div>
          ${
            __mainRuntimeContext.drawerTaskFormOpen
              ? `<div class="wx-task-create-box">
                  <input id="drawer-task-title-input" class="modal-input" maxlength="80" placeholder="${__mainRuntimeContext.tHtml("任务标题（必填）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.drawerTaskTitleDraft)}" />
                  <select id="drawer-task-owner-select" class="modal-input modal-select">
                    <option value="">${__mainRuntimeContext.tHtml("指派负责人（可选）")}</option>
                    ${memberOwnerOpts}
                  </select>
                  <input id="drawer-task-step-input" class="modal-input" maxlength="60" placeholder="${__mainRuntimeContext.tHtml("当前阶段（可选，如：初稿）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.drawerTaskStepDraft)}" />
                  <input id="drawer-task-deliv-input" class="modal-input" maxlength="260" placeholder="${__mainRuntimeContext.tHtml("交付物路径/链接（可选）")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.drawerTaskDeliverableDraft)}" />
                  <button id="drawer-task-create-submit-btn" class="mini-btn primary-text" type="button">${__mainRuntimeContext.tHtml("创建任务卡")}</button>
                </div>`
              : ""
          }
          <div class="wx-task-filter-row">
            <button class="mini-btn ${__mainRuntimeContext.groupTaskFilter === "all" ? "primary-text" : ""}" data-task-filter="all" type="button">${__mainRuntimeContext.tHtml("全部")}</button>
            <button class="mini-btn ${__mainRuntimeContext.groupTaskFilter === "in_progress" ? "primary-text" : ""}" data-task-filter="in_progress" type="button">${__mainRuntimeContext.tHtml("进行中")}</button>
            <button class="mini-btn ${__mainRuntimeContext.groupTaskFilter === "blocked" ? "primary-text" : ""}" data-task-filter="blocked" type="button">${__mainRuntimeContext.tHtml("卡住")}</button>
            <button class="mini-btn ${__mainRuntimeContext.groupTaskFilter === "done" ? "primary-text" : ""}" data-task-filter="done" type="button">${__mainRuntimeContext.tHtml("已完成")}</button>
          </div>
          <div class="wx-task-cards-list">${taskCardsHtml || `<div class="modal-hint" style="margin:4px 0;">${__mainRuntimeContext.tHtml("暂无任务卡（A2A 接力发送时自动建卡）")}</div>`}</div>
          ` : ""}
          <div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("群成员 ({0})", group.members.length)}</div>
          <div class="wx-drawer-member-grid">
            ${group.members
              .map((m) => {
                const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
                const role = group.memberRoles.find(
                  (r) => __mainRuntimeContext.sameAccountKey(r.member, m)
                )?.role;
                const memberAttr = __mainRuntimeContext.isExternalProviderId(m.providerId)
                  ? `data-desktop-ext-id="${__mainRuntimeContext.escapeHtml(m.uuid)}"`
                  : `data-provider-id="${__mainRuntimeContext.escapeHtml(m.providerId)}" data-switch-uuid="${__mainRuntimeContext.escapeHtml(m.uuid)}"`;
                const ch = Array.from((meta.alias || "A").trim())[0] || "A";
                const accRec = !__mainRuntimeContext.isExternalProviderId(m.providerId) ? __mainRuntimeContext.findAccountRecord(state, m) : undefined;
                const mPresence = accRec ? __mainRuntimeContext.resolveAccountPresence(state, accRec) : null;
                return `
                  <button class="wx-drawer-grid-item" ${memberAttr} title="${__mainRuntimeContext.escapeHtml(`${meta.alias} (${meta.providerShort})${role ? ` · ${role}` : ""}`)}" type="button">
                    ${(() => {
                      const av = __mainRuntimeContext.resolveAccountAvatarUrl(accRec);
                      return `<span class="wx-drawer-grid-avatar ${av ? "has-photo" : ""}">
                      ${av ? `<img src="${__mainRuntimeContext.escapeHtml(av)}" alt="" class="wx-avatar-img" data-avatar-fallback="${__mainRuntimeContext.escapeHtml(ch.toUpperCase())}" />` : `<span>${__mainRuntimeContext.escapeHtml(ch.toUpperCase())}</span>`}
                      ${mPresence ? __mainRuntimeContext.renderPresencePip(mPresence) : ""}
                    </span>`;
                    })()}
                    <span class="wx-drawer-grid-name">${__mainRuntimeContext.escapeHtml(meta.alias)}</span>
                  </button>
                `;
              })
              .join("")}
            <button id="drawer-group-edit-add-btn" class="wx-drawer-grid-item add" title="${__mainRuntimeContext.tHtml("添加 / 调整群成员")}" type="button">
              <span class="wx-drawer-grid-avatar add">${__mainRuntimeContext.ICON_PLUS}</span>
              <span class="wx-drawer-grid-name">${__mainRuntimeContext.tHtml("调整")}</span>
            </button>
          </div>
          ${
            group.sharedContext.trim()
              ? `<div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("共享上下文")}</div>
                 <div class="wx-drawer-context-box">${__mainRuntimeContext.escapeHtml(group.sharedContext.trim())}</div>`
              : ""
          }
          <div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("群操作")}</div>
          <div class="wx-drawer-actions">
            <button id="drawer-group-edit-btn" class="wx-drawer-btn" type="button">${__mainRuntimeContext.tHtml("编辑群名与成员")}</button>
            <button id="drawer-group-knowledge-btn" class="wx-drawer-btn" type="button">${__mainRuntimeContext.tHtml("配置共享上下文与技能")}</button>
            <button class="wx-drawer-btn" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(`group:${group.id}`)}" type="button">${__mainRuntimeContext.desktopPinnedIds.has(`group:${group.id}`) ? __mainRuntimeContext.t("取消置顶群聊") : __mainRuntimeContext.t("置顶该群聊")}</button>
            <button id="drawer-group-export-btn" class="wx-drawer-btn" type="button" ${group.messages.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("导出聊天记录 (MD)")}</button>
            <button id="drawer-group-clear-btn" class="wx-drawer-btn" type="button" ${group.messages.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.tHtml("清空群聊记录")}</button>
            <button id="drawer-group-delete-btn" class="wx-drawer-btn danger" type="button">${__mainRuntimeContext.tHtml("删除群聊")}</button>
          </div>
        </div>
      </aside>
    `;
  }

  const targetKey = __mainRuntimeContext.effectiveSwitchingKey(state) ?? state.activeAccount;
  if (!targetKey) return "";
  if (__mainRuntimeContext.isExternalProviderId(targetKey.providerId)) {
    const ext = __mainRuntimeContext.findExternalAgent(state, targetKey);
    if (!ext) return "";
    const pinId = `ext:${ext.id}`;
    return `
      <aside class="wx-detail-drawer">
        ${closeHeader}
        <div class="wx-drawer-body">
          <div class="wx-drawer-card">
            <div class="wx-drawer-title-row">
              <span class="wx-drawer-name">${__mainRuntimeContext.escapeHtml(ext.name)}</span>
              <span class="wx-brand-tag ext">${ext.kind === "openai_api" ? "OpenAI API" : __mainRuntimeContext.t("本地 CLI")}</span>
            </div>
            ${
              ext.kind === "openai_api"
                ? `<div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("模型")}</span><strong>${__mainRuntimeContext.escapeHtml(ext.model || "-")}</strong></div>
                   <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("接口地址")}</span><strong>${__mainRuntimeContext.escapeHtml(ext.baseUrl || "-")}</strong></div>`
                : `<div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("命令")}</span><strong>${__mainRuntimeContext.escapeHtml(ext.command)}</strong></div>
                   <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("工作目录")}</span><strong>${__mainRuntimeContext.escapeHtml(ext.workdir || __mainRuntimeContext.t("默认"))}</strong></div>`
            }
          </div>
          <div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("智能体操作")}</div>
          <div class="wx-drawer-actions">
            <button class="wx-drawer-btn" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(pinId)}" type="button">${__mainRuntimeContext.desktopPinnedIds.has(pinId) ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}</button>
            <button id="drawer-ext-edit-btn" class="wx-drawer-btn" type="button">${__mainRuntimeContext.tHtml("编辑直连配置")}</button>
            <button class="wx-drawer-btn" data-desktop-quick-action="external" type="button">${__mainRuntimeContext.tHtml("管理全部 API / CLI")}</button>
          </div>
        </div>
      </aside>
    `;
  }

  const acc = __mainRuntimeContext.findAccountRecord(state, targetKey);
  if (!acc) return "";
  const prov = state.providers.find((p) => p.id === acc.providerId);
  const quotaState = __mainRuntimeContext.resolveQuotaState(acc);
  const cookieExp = __mainRuntimeContext.formatCookieExpiry(acc);
  const poolSummary = __mainRuntimeContext.resolveAccountPoolSummary(state, acc);
  const drawerHealth = __mainRuntimeContext.proxyHealthMap.get(__mainRuntimeContext.proxyHealthKey(acc.providerId, acc.uuid));
  const drawerProxyText = poolSummary
    ? drawerHealth?.routeLabel
      ? drawerHealth.routeLabel
      : poolSummary.pinnedNodeName
        ? __mainRuntimeContext.t("池 · {0} · {1} (固定)", poolSummary.poolName, poolSummary.pinnedNodeName)
        : __mainRuntimeContext.t("池 · {0} (自动)", poolSummary.poolName)
    : acc.proxyUrl || __mainRuntimeContext.t("直连网络");
  const pinId = `acc:${acc.providerId}:${acc.uuid}`;
  const lightweight = __mainRuntimeContext.usesNativeDirectStage(acc);
  const presence = __mainRuntimeContext.resolveAccountPresence(state, acc);
  const canToggleLightweight =
    !__mainRuntimeContext.isMobilePlatform(state.platform)
      ? acc.providerId === "xiaodou" ||
        ((acc.providerId === "hark" || acc.providerId === "muse") &&
          (acc.authState === "authenticated" || Boolean(acc.lightweightChat)))
      : (acc.providerId === "hark" || acc.providerId === "muse") &&
        (acc.authState === "authenticated" || Boolean(acc.lightweightChat));

  return `
    <aside class="wx-detail-drawer">
      ${closeHeader}
      <div class="wx-drawer-body">
        <div class="wx-drawer-card">
          <div class="wx-drawer-title-row">
            <span class="wx-drawer-name" title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
            <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(prov ? __mainRuntimeContext.localizeProviderShortName(prov) : acc.providerId)}</span>
          </div>
          <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("运行模式")}</span><strong>${acc.providerId === "cue" || acc.providerId === "dot" || acc.providerId === "gemini" ? __mainRuntimeContext.t("⚡ 纯原生协议") : lightweight ? __mainRuntimeContext.t("⚡ 轻量原生协议") : __mainRuntimeContext.t("网页隔离模式")}</strong></div>
          <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("账号状态")}</span><strong class="${presence.state === "offline" || presence.state === "limited" ? "text-warn" : ""}" title="${__mainRuntimeContext.escapeHtml(`${presence.label}${presence.resetText ? ` (${presence.resetText})` : ""}`)}">${__mainRuntimeContext.escapeHtml(presence.label)}${presence.resetText ? ` (${__mainRuntimeContext.escapeHtml(presence.resetText)})` : ""}</strong></div>
          ${cookieExp ? `<div class="wx-drawer-kv"><span>Cookie</span><strong class="${cookieExp.tone === "critical" || cookieExp.tone === "expired" ? "text-warn" : ""}" title="${__mainRuntimeContext.escapeHtml(cookieExp.tooltip)}">${__mainRuntimeContext.escapeHtml(cookieExp.shortText)}</strong></div>` : ""}
        </div>

        ${
          acc.quotaDetail
            ? `<div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("额度与套餐")}</div>
               <div class="wx-drawer-card">${__mainRuntimeContext.renderQuotaDetailPanel(acc.quotaDetail, quotaState.status, quotaState.extraDepleted)}</div>`
            : acc.quotaText
              ? `<div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("可用额度")}</div>
                 <div class="wx-drawer-card"><div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("状态")}</span><strong title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(acc.quotaText))}">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(acc.quotaText))}</strong></div></div>`
              : ""
        }

        <div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("网络与环境隔离")}</div>
        <div class="wx-drawer-card">
          <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("代理路由")}</span><strong title="${__mainRuntimeContext.escapeHtml(drawerProxyText)}">${__mainRuntimeContext.escapeHtml(drawerProxyText)}</strong></div>
          <div class="wx-drawer-kv"><span>${__mainRuntimeContext.tHtml("伪装时区")}</span><strong title="${__mainRuntimeContext.escapeHtml(acc.timezone || __mainRuntimeContext.t("跟随系统"))}">${__mainRuntimeContext.escapeHtml(acc.timezone || __mainRuntimeContext.t("跟随系统"))}</strong></div>
        </div>

        <div class="wx-drawer-section-title">${__mainRuntimeContext.tHtml("快捷操作")}</div>
        <div class="wx-drawer-actions">
          <button class="wx-drawer-btn" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(pinId)}" type="button">${__mainRuntimeContext.desktopPinnedIds.has(pinId) ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶该账号")}</button>
          <button class="wx-drawer-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-rename-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("编辑名称 / 代理 / Cookie")}</button>
          ${
            canToggleLightweight
              ? `<button class="wx-drawer-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-lightweight-enabled="${lightweight ? "1" : "0"}" type="button">${lightweight ? __mainRuntimeContext.t("切换网页隔离模式") : __mainRuntimeContext.t("切换轻量原生对话")}</button>`
              : ""
          }
          ${
            acc.providerId !== "cue" &&
            (__mainRuntimeContext.supportsAccountProxy(state.platform) || __mainRuntimeContext.isMobilePlatform(state.platform))
              ? `<button class="wx-drawer-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-copy-cookie-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("复制 Cookie")}</button>`
              : ""
          }
          <button class="wx-drawer-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-reload-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("刷新账号页面")}</button>
          <button class="wx-drawer-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-relogin-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("清理会话并重登")}</button>
          ${
            acc.providerId === "cue"
              ? `<button id="cue-browser-login-btn" class="wx-drawer-btn" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重新授权登录")}</button>
                 <button id="cue-toggle-paste-btn" class="wx-drawer-btn" type="button">${__mainRuntimeContext.tHtml("粘贴 Token / Cookie")}</button>
                 <button id="cue-logout-btn" class="wx-drawer-btn danger" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("退出当前账号")}</button>`
              : ""
          }
          ${
            acc.providerId === "xiaodou"
              ? `<button id="xiaodou-logout-btn" class="wx-drawer-btn danger" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("退出当前账号")}</button>`
              : ""
          }
          ${
            acc.providerId === "dot"
              ? `<button id="dot-browser-login-btn" class="wx-drawer-btn" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重新授权登录")}</button>
                 <button id="dot-toggle-paste-btn" class="wx-drawer-btn" type="button">${__mainRuntimeContext.tHtml("粘贴回调 / Token")}</button>
                 <button id="dot-logout-btn" class="wx-drawer-btn danger" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("退出当前账号")}</button>`
              : ""
          }
          ${
            acc.providerId === "gemini"
              ? `<button id="gemini-open-browser-btn" class="wx-drawer-btn" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("在外部浏览器打开")}</button>
                 <button id="gemini-toggle-paste-btn" class="wx-drawer-btn" type="button">${__mainRuntimeContext.tHtml("导入 / 更新 Cookie")}</button>
                 <button id="gemini-logout-btn" class="wx-drawer-btn danger" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("退出当前账号")}</button>`
              : ""
          }
          <button class="wx-drawer-btn danger" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("移除该账号")}</button>
        </div>
      </div>
    </aside>
  `;
}

export function renderDirectChatShell(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot, cfg: DirectShellConfig): string {
  const directChat: CueDirectChatRecord | undefined = (state.cueDirectChats ?? []).find(
    (c) => (c.providerId ?? "cue") === cfg.providerId && c.accountUuid === cfg.uuid
  );
  const allMessages = directChat?.messages ?? [];
  const q = __mainRuntimeContext.directSearchQuery.trim().toLowerCase();
  const draftKey = `${cfg.providerId}:${cfg.uuid}`;
  const owner = `direct:${draftKey}:${directChat?.activeTopicId ?? ""}`;
  const page = __mainRuntimeContext.chatPage(state, owner, allMessages, q);
  const draftVal = __mainRuntimeContext.cueDirectDrafts[draftKey] ?? "";
  const attached = __mainRuntimeContext.directAttachedFiles[draftKey] ?? [];
  const hasBusyMsg = allMessages.some(
    (m) => m.status === "sending" || m.status === "streaming" || m.status === "queued"
  );

  const isMobile = __mainRuntimeContext.isMobilePlatform(state.platform);
  let prevDirectMsgMs: number | null = null;
  const msgsHtml =
    allMessages.length === 0
      ? `
        <div class="group-empty-chat">
          <div class="group-empty-title">${__mainRuntimeContext.escapeHtml(cfg.emptyTitle)}</div>
          <div class="group-empty-desc">${__mainRuntimeContext.escapeHtml(cfg.emptyDesc)}</div>
        </div>
      `
      : page.visible === 0
        ? `
          <div class="group-empty-chat">
            <div class="group-empty-title">${__mainRuntimeContext.tHtml("未找到匹配消息")}</div>
            <div class="group-empty-desc">${__mainRuntimeContext.tHtml("关键词「{0}」无命中结果。", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.directSearchQuery))}</div>
          </div>
        `
        : page.messages
            .map((msg) => {
              const showTimeDivider = __mainRuntimeContext.shouldShowChatTimeDivider(prevDirectMsgMs, msg.createdAtMs);
              prevDirectMsgMs = msg.createdAtMs;
              const timeDividerHtml = showTimeDivider
                ? `<div class="chat-time-divider"><span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatChatDividerTime(msg.createdAtMs))}</span></div>`
                : "";
              if (msg.role === "user") {
                const userMedia = msg.media ?? [];
                const userMediaHtml = userMedia.length > 0 ? __mainRuntimeContext.renderMessageMediaHtml(userMedia, { providerId: cfg.providerId, accountUuid: cfg.uuid }) : "";
                return `
                  ${timeDividerHtml}
                  <div class="group-msg user" data-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}">
                    <div class="group-msg-user-col">
                      <div class="group-bubble user">
                        ${userMediaHtml}
                        ${msg.content.trim() ? `<div class="group-msg-text md-rendered">${__mainRuntimeContext.renderMessageTextWithMentions(msg.content, [])}</div>` : ""}
                      </div>
                      ${msg.content.trim() || userMedia.length > 0 ? `<div class="chat-msg-actions user">${msg.content.trim() ? `<button class="mini-link-btn" data-copy-direct-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button">${__mainRuntimeContext.tHtml("复制")}</button><button class="mini-link-btn" data-save-note-direct-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button">${__mainRuntimeContext.tHtml("存笔记")}</button>` : ""}<button class="mini-link-btn" data-resend-direct-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button" ${__mainRuntimeContext.cueDirectSending ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重发")}</button></div>` : ""}
                    </div>
                    ${__mainRuntimeContext.renderUserAvatarHtml()}
                  </div>
                `;
              }
              const statusPill =
                msg.status === "sending"
                  ? `<span class="group-status-pill sending">${__mainRuntimeContext.tHtml("思考中…")}</span>`
                  : msg.status === "streaming"
                    ? `<span class="group-status-pill streaming">${__mainRuntimeContext.tHtml("输入中…")}</span>`
                    : msg.status === "waiting_approval"
                      ? `<span class="group-status-pill warn">${__mainRuntimeContext.tHtml("待授权确认")}</span>`
                      : msg.status === "needs_auth"
                        ? `<span class="group-status-pill warn">${__mainRuntimeContext.tHtml("需重新授权")}</span>`
                        : msg.status === "error"
                          ? `<span class="group-status-pill err">${__mainRuntimeContext.tHtml("发送失败")}</span>`
                          : "";
              const mediaItems = msg.media ?? [];
              const mediaHtml = __mainRuntimeContext.renderMessageMediaHtml(mediaItems, { providerId: cfg.providerId, accountUuid: cfg.uuid });
              const hasNoteActions = (msg.noteActions?.length ?? 0) > 0;
              const displayDirectContent = hasNoteActions
                ? __mainRuntimeContext.stripNoteActionBlocksForDisplay(msg.content)
                : msg.content;
              const noteActionsHtml = __mainRuntimeContext.renderAiNoteActionsHtml(
                state,
                "direct",
                `${cfg.providerId}:${cfg.uuid}`,
                msg
              );
              const bodyContent =
                displayDirectContent.trim() || mediaHtml
                  ? `${displayDirectContent.trim() ? `<div class="group-msg-text md-rendered">${__mainRuntimeContext.renderMessageTextWithMentions(displayDirectContent, [])}</div>` : ""}${mediaHtml}`
                  : hasNoteActions
                    ? ""
                    : msg.status === "sending"
                      ? `<div class="group-msg-pending">${__mainRuntimeContext.tHtml("已建立连接，正在思考…")}</div>`
                      : msg.status === "streaming"
                        ? `<div class="group-msg-pending">${__mainRuntimeContext.tHtml("正在输入回复内容…")}</div>`
                        : "";
              const approvalHtml =
                msg.status === "waiting_approval" && msg.pendingApproval
                  ? `<div class="direct-approval-card">
                      <div class="direct-approval-title">${__mainRuntimeContext.tHtml("需要授权确认")}</div>
                      <div class="direct-approval-summary">${__mainRuntimeContext.escapeHtml(msg.pendingApproval.summary)}</div>
                      <div class="direct-approval-actions">
                        ${msg.pendingApproval.options
                          .map(
                            (opt) =>
                              `<button class="btn mini-test-btn direct-approve-action-btn ${opt.destructive ? "danger-outline" : "primary"}" data-approve-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-approve-decision="${__mainRuntimeContext.escapeHtml(opt.decision)}" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(opt.label)}</button>`
                          )
                          .join("")}
                        ${cfg.canSwitchWebView ? `<button class="btn mini-test-btn direct-switch-webview-btn" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("切回网页端处理")}</button>` : ""}
                      </div>
                    </div>`
                  : "";
              const errHtml =
                msg.status === "error" || msg.status === "needs_auth"
                  ? `<div class="group-error-box">
                      ${msg.error ? `<span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(msg.error))}</span>` : ""}
                      <div class="direct-error-inline-actions">
                        <button class="btn mini-test-btn" data-direct-retry-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重试")}</button>
                        ${cfg.canSwitchWebView ? `<button class="btn mini-test-btn direct-switch-webview-btn" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("切回网页端处理")}</button>` : ""}
                      </div>
                    </div>`
                  : "";
              const isInFlight =
                msg.status === "sending" || msg.status === "streaming" || msg.status === "queued";
              const cancelBtnHtml = isInFlight
                ? `<button class="mini-link-btn" data-direct-cancel-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button">${__mainRuntimeContext.tHtml("停止")}</button>`
                : "";
              const copyBtnHtml = !isInFlight && msg.content.trim()
                ? `<button class="mini-link-btn" data-copy-direct-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button">${__mainRuntimeContext.tHtml("复制")}</button><button class="mini-link-btn" data-save-note-direct-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button">${__mainRuntimeContext.tHtml("存笔记")}</button>`
                : "";
              const metaParts = [
                !isMobile ? `<span class="group-msg-name">${__mainRuntimeContext.escapeHtml(cfg.displayName)}</span>` : "",
                statusPill,
                cancelBtnHtml,
              ]
                .filter(Boolean)
                .join("");
              return `
                ${timeDividerHtml}
                <div class="group-msg assistant" data-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}">
                  <div class="group-msg-avatar">${cfg.avatarHtml}</div>
                  <div class="group-msg-main">
                    ${metaParts ? `<div class="group-msg-meta">${metaParts}</div>` : ""}
                    <div class="group-bubble assistant ${msg.status === "needs_auth" || msg.status === "waiting_approval" ? "needs-auth" : msg.status === "error" ? "has-error" : ""}">
                      ${bodyContent}
                      ${approvalHtml}
                      ${noteActionsHtml}
                      ${__mainRuntimeContext.renderChatWorkflowActionsHtml(msg.content)}
                      ${errHtml}
                    </div>
                    ${copyBtnHtml ? `<div class="chat-msg-actions assistant">${copyBtnHtml}</div>` : ""}
                  </div>
                </div>
              `;
            })
            .join("");

  const canNewTopic = allMessages.length > 0 || Boolean(directChat?.threadUrl);
  const wrapTag = cfg.isModal ? "div" : "main";
  const wrapClass = cfg.isModal
    ? "modal-card cue-stage-modal cue-direct-modal"
    : "group-chat-stage cue-direct-stage";
  const attachTrayHtml = __mainRuntimeContext.renderComposerAttachTray(attached, "data-remove-attach-idx");
  const attachTitle = isMobile
    ? __mainRuntimeContext.t("附加图片或文件（单次最多 6 个，单文件 ≤ 50MB）")
    : __mainRuntimeContext.t("附加图片或文件（≤ 50MB 直接上传，> 50MB 自动按本地路径引用；最多 6 个）");
  const inputPlaceholder = isMobile
    ? __mainRuntimeContext.t("给 {0} 发消息…", cfg.displayName)
    : __mainRuntimeContext.t("给 {0} 发消息（支持图片/文件拖入或粘贴，Enter 发送，Shift+Enter 换行）", cfg.displayName);

  const archivedTopics: DirectChatTopic[] = directChat?.archivedTopics ?? [];
  const hasTopics = archivedTopics.length > 0;
  const activeTopicTitle = directChat?.activeTopicTitle?.trim() || __mainRuntimeContext.t("当前对话");
  const topicsPopoverHtml =
    __mainRuntimeContext.directTopicsOpen && (hasTopics || allMessages.length > 0)
      ? `
        <div class="direct-topics-popover" role="menu">
          <div class="direct-topics-head">
            <span>${__mainRuntimeContext.tHtml("历史话题 ({0})", archivedTopics.length)}</span>
            <button id="direct-topics-close-btn" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
          </div>
          <div class="direct-topic-item active">
            <div class="direct-topic-main">
              <div class="direct-topic-title">${__mainRuntimeContext.escapeHtml(activeTopicTitle)}</div>
              <div class="direct-topic-meta">${__mainRuntimeContext.tHtml("进行中 · {0} 条消息", allMessages.length + (state.historyStarts?.[owner] ?? 0))}</div>
            </div>
            ${allMessages.length > 0 ? `<button class="mini-link-btn danger" data-delete-topic-id="__current__" type="button" title="${__mainRuntimeContext.tHtml("清空当前对话记录")}">${__mainRuntimeContext.tHtml("清空")}</button>` : ""}
          </div>
          ${archivedTopics
            .map(
              (t) => `
              <div class="direct-topic-item">
                <button class="direct-topic-pick" data-switch-topic-id="${__mainRuntimeContext.escapeHtml(t.id)}" type="button">
                  <div class="direct-topic-title">${__mainRuntimeContext.escapeHtml(t.title)}</div>
                  <div class="direct-topic-meta">${__mainRuntimeContext.tHtml("{0} · {1} 条消息", __mainRuntimeContext.formatShortTime(t.updatedAtMs), t.messages.length + (state.historyStarts?.[`direct:${draftKey}:${t.id}`] ?? 0))}</div>
                </button>
                <button class="mini-link-btn danger" data-delete-topic-id="${__mainRuntimeContext.escapeHtml(t.id)}" type="button" title="${__mainRuntimeContext.tHtml("删除话题")}">×</button>
              </div>
            `
            )
            .join("")}
        </div>
      `
      : "";

  const headerHtml =
    !isMobile && !cfg.isModal
      ? `
      <div class="group-chat-header cue-direct-header wx-direct-header" data-wx-drag="1">
        <div class="cue-direct-identity wx-direct-ident" data-wx-drag="1">
          ${__mainRuntimeContext.renderDesktopPaneToggleGroup()}
          ${cfg.presenceDotHtml ?? ""}
          <span class="cue-direct-name">${__mainRuntimeContext.escapeHtml(cfg.displayName)}</span>
          ${cfg.modeSegHtml ?? cfg.badgeHtml}
          ${cfg.quotaPillHtml ?? ""}
        </div>
        <div class="group-header-actions cue-direct-actions">
          <button id="direct-search-toggle-btn" class="btn ${__mainRuntimeContext.directSearchOpen ? "primary" : ""}" type="button" title="${__mainRuntimeContext.tHtml("搜索当前对话")}">${__mainRuntimeContext.ICON_SEARCH}</button>
          <button id="direct-export-md-btn" class="btn" type="button" title="${__mainRuntimeContext.tHtml("导出为 Markdown")}" ${allMessages.length === 0 ? "disabled" : ""}>${__mainRuntimeContext.ICON_EXPORT}</button>
          ${hasTopics ? `<div class="direct-topics-wrap"><button id="direct-topics-toggle-btn" class="btn ${__mainRuntimeContext.directTopicsOpen ? "primary" : ""}" type="button" title="${__mainRuntimeContext.tHtml("切换历史话题")}">${__mainRuntimeContext.ICON_HISTORY}<span>${__mainRuntimeContext.tHtml("话题({0})", archivedTopics.length)}</span></button>${topicsPopoverHtml}</div>` : ""}
          <button id="cue-direct-new-topic-btn" class="btn" type="button" ${!canNewTopic || __mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("新对话")}</button>
          ${cfg.extraHeaderActionsHtml}
          ${cfg.logoutBtnHtml ?? ""}
        </div>
      </div>
      ${cfg.limitBannerHtml ?? ""}
      `
      : `
      <div class="group-chat-header cue-direct-header wx-mob-chat-header">
        <div class="cue-direct-identity wx-mob-direct-ident">
          ${isMobile && cfg.isModal ? `<button id="modal-cancel-btn" class="ghost-icon-btn mobile-chat-back-btn" type="button" aria-label="${__mainRuntimeContext.tHtml("返回")}">←</button>` : ""}
          ${cfg.presenceDotHtml ?? ""}
          <div class="cue-direct-title-col">
            <div class="cue-direct-title-row">
              <span class="cue-direct-name">${__mainRuntimeContext.escapeHtml(cfg.displayName)}</span>
              ${cfg.modeSegHtml ?? cfg.badgeHtml}
            </div>
            ${cfg.quotaPillHtml ? `<div class="cue-direct-sub">${cfg.quotaPillHtml}</div>` : cfg.subHtml ? `<div class="cue-direct-sub">${cfg.subHtml}</div>` : ""}
          </div>
        </div>
        <div class="group-header-actions cue-direct-actions wx-mob-hdr-ops">
          <button id="direct-search-toggle-btn" class="wx-hdr-btn icon-only ${__mainRuntimeContext.directSearchOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("搜索当前对话")}">${__mainRuntimeContext.ICON_SEARCH}</button>
          ${hasTopics ? `<div class="direct-topics-wrap"><button id="direct-topics-toggle-btn" class="wx-hdr-btn ${__mainRuntimeContext.directTopicsOpen ? "active" : ""}" type="button" title="${__mainRuntimeContext.tHtml("历史话题")}">${__mainRuntimeContext.tHtml("话题({0})", archivedTopics.length)}</button>${topicsPopoverHtml}</div>` : ""}
          <button id="cue-direct-new-topic-btn" class="wx-hdr-btn" type="button" ${!canNewTopic || __mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("新对话")}</button>
          ${cfg.extraHeaderActionsHtml}
          ${cfg.logoutBtnHtml ?? ""}
          ${cfg.isModal && !isMobile ? `<button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${__mainRuntimeContext.tHtml("关闭")}">✕</button>` : ""}
        </div>
      </div>
      ${cfg.limitBannerHtml ?? ""}
      `;

  return `
    <${wrapTag} class="${wrapClass}" data-direct-provider="${__mainRuntimeContext.escapeHtml(cfg.providerId)}" data-cue-uuid="${__mainRuntimeContext.escapeHtml(cfg.uuid)}">
      ${headerHtml}
      ${cfg.cueAgentBarHtml ?? ""}
      ${
        __mainRuntimeContext.directSearchOpen
          ? `<div class="chat-search-bar">
              <input id="direct-search-input" class="chat-search-input" placeholder="${__mainRuntimeContext.tHtml("搜索当前对话消息内容…")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.directSearchQuery)}" />
              ${q ? `<span class="chat-search-count">${__mainRuntimeContext.tHtml("匹配 {0} / {1}", page.visible, page.total)}</span>` : ""}
              <button id="direct-search-clear-btn" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("关闭")}</button>
            </div>`
          : ""
      }
      ${cfg.drawerHtml ?? ""}
      ${__mainRuntimeContext.cueStageError ? `<div class="update-error-box cue-direct-err" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.cueStageError))}</div>` : ""}
      <div class="group-messages" data-chat-scroll-key="direct:${__mainRuntimeContext.escapeHtml(cfg.providerId)}:${__mainRuntimeContext.escapeHtml(cfg.uuid)}">${__mainRuntimeContext.renderHistory(page)}${msgsHtml}</div>
      <div class="group-composer cue-direct-composer">
        <input id="direct-file-input" type="file" multiple hidden />
        <div id="direct-slash-menu" class="group-mention-menu slash-menu" hidden></div>
        <div class="group-input-row">
          <button id="direct-attach-btn" class="btn direct-attach-btn" type="button" title="${__mainRuntimeContext.escapeHtml(attachTitle)}" ${__mainRuntimeContext.cueDirectSending ? "disabled" : ""}>+</button>
          <button id="direct-template-btn" class="btn direct-attach-btn" type="button" title="${__mainRuntimeContext.tHtml("管理 / 插入 Prompt 模板（输入 / 也可呼出）")}">${__mainRuntimeContext.ICON_TEMPLATE}</button>
          <button id="direct-note-btn" class="btn direct-attach-btn" type="button" title="${__mainRuntimeContext.tHtml("从笔记本引用内容")}">${__mainRuntimeContext.ICON_NOTEBOOK_SM}</button>
          ${!isMobile ? `<button class="btn direct-attach-btn" data-insert-workflow-prompt="direct" type="button" title="${__mainRuntimeContext.tHtml("让当前 AI 生成可导入创意工作台的工作流")}">✨</button>` : ""}
          <div class="composer-input-box">
            ${attachTrayHtml}
            <textarea
              id="cue-direct-input"
              class="group-chat-input"
              rows="1"
              placeholder="${__mainRuntimeContext.escapeHtml(inputPlaceholder)}"
            >${__mainRuntimeContext.escapeHtml(draftVal)}</textarea>
          </div>
          ${
            hasBusyMsg
              ? `<button id="cue-direct-stop-btn" class="btn danger-outline group-send-btn" type="button" data-stop-msg-id="${__mainRuntimeContext.escapeHtml(allMessages.slice().reverse().find((m) => m.status === "sending" || m.status === "streaming" || m.status === "queued")?.id ?? "")}">${__mainRuntimeContext.tHtml("停止")}</button>`
              : `<button id="cue-direct-send-btn" class="btn primary group-send-btn" type="button" ${__mainRuntimeContext.cueDirectSending ? "disabled" : ""}>${__mainRuntimeContext.cueDirectSending ? __mainRuntimeContext.t("发送中…") : __mainRuntimeContext.t("发送")}</button>`
          }
        </div>
      </div>
    </${wrapTag}>
  `;
}

export function renderGroupMessagesHtml(__mainRuntimeContext: MainRuntimeContext,
  state: ManagerSnapshot,
  activeGroup: GroupChatRecord,
  memberAliases: string[],
  page = __mainRuntimeContext.chatPage(state, `group:${activeGroup.id}`, activeGroup.messages, __mainRuntimeContext.groupSearchQuery.trim().toLowerCase())
): string {
  const groupAliasCounts = new Map<string, number>();
  for (const m of activeGroup.members) {
    const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
    const k = meta.alias.trim().toLowerCase();
    groupAliasCounts.set(k, (groupAliasCounts.get(k) ?? 0) + 1);
  }
  let prevGroupMsgMs: number | null = null;
  return __mainRuntimeContext.renderHistory(page) + (activeGroup.messages.length === 0
    ? `
      <div class="group-empty-chat">
        <div class="group-empty-title">${__mainRuntimeContext.tHtml("群聊已就绪")}</div>
        <div class="group-empty-desc">${__mainRuntimeContext.tHtml("可在下方切换「并行」「评审流」或「A2A 接力」协作模式；输入 @ 可模糊点名，网页成员将自动绑定独立专属会话。")}</div>
      </div>
    `
    : page.visible === 0
      ? `
        <div class="group-empty-chat">
          <div class="group-empty-title">${__mainRuntimeContext.tHtml("未找到匹配消息")}</div>
          <div class="group-empty-desc">${__mainRuntimeContext.tHtml("关键词「{0}」无命中结果。", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.groupSearchQuery))}</div>
        </div>
      `
      : page.messages
          .map((msg: GroupChatMessage) => {
            const showTimeDivider = __mainRuntimeContext.shouldShowChatTimeDivider(prevGroupMsgMs, msg.createdAtMs);
            prevGroupMsgMs = msg.createdAtMs;
            const timeDividerHtml = showTimeDivider
              ? `<div class="chat-time-divider"><span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatChatDividerTime(msg.createdAtMs))}</span></div>`
              : "";
            if (msg.role === "user") {
              const targetSummary =
                !msg.content.includes("@") &&
                msg.targets.length > 0 &&
                msg.targets.length < activeGroup.members.length
                  ? `<div class="group-msg-targets">@${msg.targets
                      .map((t) => {
                        const meta = __mainRuntimeContext.resolveMemberMeta(state, t);
                        const isDup =
                          (groupAliasCounts.get(meta.alias.trim().toLowerCase()) ?? 0) > 1;
                        return isDup
                          ? `${meta.alias}(${__mainRuntimeContext.memberProviderTag(t.providerId)})`
                          : meta.alias;
                      })
                      .map(__mainRuntimeContext.escapeHtml)
                      .join(" · @")}</div>`
                  : "";
              const quotedRefMsg = msg.replyToId
                ? activeGroup.messages.find((m) => m.id === msg.replyToId)
                : undefined;
              const quotedRefHtml = quotedRefMsg?.content.trim()
                ? (() => {
                    const qSender =
                      quotedRefMsg.role === "user"
                        ? __mainRuntimeContext.t("我")
                        : __mainRuntimeContext.resolveGroupMessageSenderName(state, quotedRefMsg);
                    const qSnippet = quotedRefMsg.content.replace(/\s+/g, " ").trim().slice(0, 120);
                    return `<div class="group-msg-quote-ref"><span class="group-msg-quote-sender">${__mainRuntimeContext.escapeHtml(qSender)}：</span>${__mainRuntimeContext.escapeHtml(qSnippet)}</div>`;
                  })()
                : "";
              const userMediaHtml = __mainRuntimeContext.renderMessageMediaHtml(msg.media ?? []);
              const userTextHtml = msg.content.trim()
                ? `<div class="group-msg-text md-rendered">${__mainRuntimeContext.renderMessageTextWithMentions(msg.content, memberAliases)}</div>`
                : !userMediaHtml
                  ? `<div class="group-msg-text md-rendered"></div>`
                  : "";
              const quoteUserBtnHtml = msg.content.trim()
                ? `<button class="group-pin-icon-btn" data-quote-group-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("引用回复")}" aria-label="${__mainRuntimeContext.tHtml("引用回复")}" type="button">${__mainRuntimeContext.ICON_QUOTE}</button>`
                : "";
              return `
                ${timeDividerHtml}
                <div class="group-msg user" data-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}">
                  <div class="group-msg-user-col">
                    <div class="group-bubble user">
                      ${targetSummary}
                      ${quotedRefHtml}
                      ${userTextHtml}
                      ${userMediaHtml}
                      <div class="group-save-ctx-wrap">
                        <button class="group-pin-icon-btn" data-resend-group-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("重发消息")}" aria-label="${__mainRuntimeContext.tHtml("重发消息")}" type="button" ${__mainRuntimeContext.groupSending ? "disabled" : ""}>${__mainRuntimeContext.ICON_REFRESH}</button>
                        ${quoteUserBtnHtml}
                        <button class="group-pin-icon-btn" data-copy-group-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("复制消息")}" aria-label="${__mainRuntimeContext.tHtml("复制消息")}" type="button">${__mainRuntimeContext.ICON_COPY}</button>
                        <button class="group-pin-icon-btn" data-save-note-group-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("存到笔记本")}" aria-label="${__mainRuntimeContext.tHtml("存到笔记本")}" type="button">${__mainRuntimeContext.ICON_NOTEBOOK_SM}</button>
                        <button class="group-pin-icon-btn" data-pin-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("沉淀到共享上下文")}" aria-label="${__mainRuntimeContext.tHtml("沉淀到共享上下文")}" type="button">${__mainRuntimeContext.ICON_PIN}</button>
                      </div>
                    </div>
                  </div>
                  ${__mainRuntimeContext.renderUserAvatarHtml()}
                </div>
              `;
            }

            const senderKey = msg.sender;
            const meta = senderKey ? __mainRuntimeContext.resolveMemberMeta(state, senderKey) : null;
            const senderDisplayName = __mainRuntimeContext.resolveGroupMessageSenderName(state, msg);
            const isRunning = (message: GroupChatMessage) =>
              message.status === "queued" || message.status === "sending" || message.status === "streaming";
            const unconfirmed = Boolean(msg.task?.submissionUnconfirmed);
            const isDot = senderKey?.providerId === "dot";
            const waitingDispatch = msg.task?.awaitDispatch && isRunning(msg);
            const isCommanderSummary = msg.task?.kind === "commander_summary";
            const canContinueCommander = msg.status === "done" && msg.task?.hasDispatch &&
              !activeGroup.messages.some((other) =>
                other.task?.userMsgId === msg.task?.userMsgId &&
                (other.hopDepth ?? 0) === (msg.hopDepth ?? 0) + 1 &&
                (other.task?.kind === "commander_summary" || isRunning(other))
              );
            const canSummarizeAgain = msg.status === "done" && isCommanderSummary &&
              !activeGroup.messages.some((other) =>
                other.task?.userMsgId === msg.task?.userMsgId &&
                other.hopDepth === msg.hopDepth && isRunning(other)
              );
            const jumpAttrs = senderKey
              ? meta?.isExternal
                ? `data-open-ext-agent-id="${__mainRuntimeContext.escapeHtml(senderKey.uuid)}"`
                : `data-jump-provider="${__mainRuntimeContext.escapeHtml(senderKey.providerId)}" data-jump-uuid="${__mainRuntimeContext.escapeHtml(senderKey.uuid)}"`
              : "";
            const statusPill =
              msg.status === "queued"
                ? `<span class="group-status-pill queued">${__mainRuntimeContext.tHtml("候场中")}</span>`
                : msg.status === "sending"
                  ? `<span class="group-status-pill sending">${__mainRuntimeContext.tHtml("思考中…")}</span>`
                  : msg.status === "streaming"
                    ? `<span class="group-status-pill streaming">${waitingDispatch ? __mainRuntimeContext.tHtml("等待派单") : __mainRuntimeContext.tHtml("输入中…")}</span>`
                    : msg.status === "waiting_approval"
                      ? `<span class="group-status-pill warn">${__mainRuntimeContext.tHtml("待交互确认")}</span>`
                      : msg.status === "needs_auth"
                        ? `<span class="group-status-pill warn">${__mainRuntimeContext.tHtml("需重新登录")}</span>`
                        : msg.status === "error"
                          ? `<span class="group-status-pill err">${unconfirmed ? __mainRuntimeContext.tHtml("提交待确认") : __mainRuntimeContext.tHtml("发送受阻")}</span>`
                          : "";
            const stagePill = msg.stageLabel
              ? `<span class="group-stage-pill">${__mainRuntimeContext.escapeHtml(msg.stageLabel)}</span>`
              : "";

            const mediaItems = msg.media ?? [];
            const mediaHtml = __mainRuntimeContext.renderMessageMediaHtml(mediaItems, senderKey ? { providerId: senderKey.providerId, accountUuid: senderKey.uuid } : undefined);

            const hasNoteActions = (msg.noteActions?.length ?? 0) > 0;
            const displayGroupContent = hasNoteActions
              ? __mainRuntimeContext.stripNoteActionBlocksForDisplay(msg.content)
              : msg.content;
            const noteActionsHtml = __mainRuntimeContext.renderAiNoteActionsHtml(
              state,
              "group",
              activeGroup.id,
              msg
            );
            const bodyContent =
              displayGroupContent.trim() || mediaHtml
                ? `${displayGroupContent.trim() ? `<div class="group-msg-text md-rendered">${__mainRuntimeContext.renderMessageTextWithMentions(displayGroupContent, memberAliases)}</div>` : ""}${mediaHtml}`
                : hasNoteActions
                  ? ""
                  : msg.status === "queued"
                    ? `<div class="group-msg-pending">${__mainRuntimeContext.tHtml("正在协调成员次序，稍后接入发言…")}</div>`
                    : msg.status === "sending"
                      ? `<div class="group-msg-pending">${__mainRuntimeContext.tHtml("已收到问题，正在组织思路…")}</div>`
                      : msg.status === "streaming"
                        ? `<div class="group-msg-pending">${__mainRuntimeContext.tHtml("正在输入回复内容…")}</div>`
                        : "";

            const canSyncReply = Boolean(
              senderKey &&
                !meta?.isExternal &&
                !isRunning(msg) && msg.status !== "waiting_approval" &&
                (isDot ? msg.task?.dotReceipt && unconfirmed
                  : !__mainRuntimeContext.isMobilePlatform(state.platform) && senderKey.providerId !== "cue")
            );
            const isSyncing = __mainRuntimeContext.syncingMsgIds.has(msg.id);
            const syncBtnHtml = canSyncReply
              ? `<button class="group-pin-icon-btn ${isSyncing ? "is-spinning" : ""}" data-sync-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("同步最新回复（不重发）")}" aria-label="${__mainRuntimeContext.tHtml("同步最新回复")}" type="button" ${isSyncing ? "disabled" : ""}>${__mainRuntimeContext.ICON_REFRESH}</button>`
              : "";
            const pinBtnHtml = msg.content.trim()
              ? `<button class="group-pin-icon-btn" data-pin-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("沉淀到共享上下文")}" aria-label="${__mainRuntimeContext.tHtml("沉淀到共享上下文")}" type="button">${__mainRuntimeContext.ICON_PIN}</button>`
              : "";
            const quoteBtnHtml = msg.content.trim()
              ? `<button class="group-pin-icon-btn" data-quote-group-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("引用回复")}" aria-label="${__mainRuntimeContext.tHtml("引用回复")}" type="button">${__mainRuntimeContext.ICON_QUOTE}</button>`
              : "";
            const copyBtnHtml = msg.content.trim()
              ? `${quoteBtnHtml}<button class="group-pin-icon-btn" data-copy-group-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("复制消息")}" aria-label="${__mainRuntimeContext.tHtml("复制消息")}" type="button">${__mainRuntimeContext.ICON_COPY}</button><button class="group-pin-icon-btn" data-save-note-group-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-tooltip="${__mainRuntimeContext.tHtml("存到笔记本")}" aria-label="${__mainRuntimeContext.tHtml("存到笔记本")}" type="button">${__mainRuntimeContext.ICON_NOTEBOOK_SM}</button>`
              : "";
            const pinHoverAction =
              syncBtnHtml || pinBtnHtml || copyBtnHtml
                ? `<div class="group-save-ctx-wrap ${isSyncing ? "is-active" : ""}">${copyBtnHtml}${syncBtnHtml}${pinBtnHtml}</div>`
                : "";

            const groupApprovalCard =
              msg.status === "waiting_approval" && msg.pendingApproval
                ? (() => {
                    const ap = msg.pendingApproval;
                    const inputMode = ap.inputMode;
                    const draftInputVal = __mainRuntimeContext.groupApprovalInputDrafts[msg.id] ?? "";
                    const defaultPh =
                      inputMode === "password"
                        ? __mainRuntimeContext.t("请输入密码或口令（不会保存到记录）")
                        : __mainRuntimeContext.t("请输入内容后继续");
                    const inputHtml = inputMode
                      ? `<input id="group-approval-input-${__mainRuntimeContext.escapeHtml(msg.id)}" class="modal-input group-approval-input" type="${inputMode === "password" ? "password" : "text"}" data-group-approval-input="${__mainRuntimeContext.escapeHtml(msg.id)}" placeholder="${__mainRuntimeContext.escapeHtml(ap.inputPlaceholder ? __mainRuntimeContext.tBackend(ap.inputPlaceholder) : defaultPh)}" value="${__mainRuntimeContext.escapeHtml(draftInputVal)}" autocomplete="off" />`
                      : "";
                    return `
                      <div class="direct-approval-card">
                        <div class="direct-approval-title">${inputMode ? __mainRuntimeContext.tHtml("需要输入信息继续") : __mainRuntimeContext.tHtml("需要授权确认")}</div>
                        <div class="direct-approval-summary">${__mainRuntimeContext.escapeHtml(ap.summary)}</div>
                        ${inputHtml}
                        <div class="direct-approval-actions">
                          ${ap.options
                            .map(
                              (opt) =>
                                `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-group-approve-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-group-approve-decision="${__mainRuntimeContext.escapeHtml(opt.decision)}" type="button">${__mainRuntimeContext.escapeHtml(opt.label)}</button>`
                            )
                            .join("")}
                          ${senderKey && !meta?.isExternal ? `<button class="btn mini-test-btn" type="button" ${jumpAttrs}>${__mainRuntimeContext.tHtml("切回网页端")}</button>` : ""}
                        </div>
                      </div>
                    `;
                  })()
                : "";

            const authCard =
              msg.status === "needs_auth"
                ? `
                  <div class="group-auth-card">
                    <span>${__mainRuntimeContext.escapeHtml(msg.error ? __mainRuntimeContext.tBackend(msg.error) : __mainRuntimeContext.t("检测到安全授权弹窗，请切到该账号确认后重试"))}</span>
                    <div class="group-error-ops">
                      <button class="mini-btn primary-text" data-retry-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}"${unconfirmed ? " data-force-retry" : ""} type="button">${__mainRuntimeContext.tHtml("重试")}</button>
                      ${canSyncReply ? `<button class="mini-btn" data-sync-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button" ${isSyncing ? "disabled" : ""}>${isSyncing ? __mainRuntimeContext.t("同步中…") : __mainRuntimeContext.t("同步回复")}</button>` : ""}
                      ${senderKey ? `<button class="mini-btn warn-btn" type="button" ${jumpAttrs}>${__mainRuntimeContext.tHtml("前往该账号授权 →")}</button>` : ""}
                    </div>
                  </div>
                `
                : msg.status === "error" && msg.error
                  ? `
                    <div class="group-error-box">
                      <span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(msg.error))}</span>
                      <div class="group-error-ops">
                        <button class="mini-btn primary-text" data-retry-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}"${unconfirmed ? " data-force-retry" : ""} type="button">${__mainRuntimeContext.tHtml("重试")}</button>
                        ${canSyncReply ? `<button class="mini-btn" data-sync-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button" ${isSyncing ? "disabled" : ""}>${isSyncing ? __mainRuntimeContext.t("同步中…") : __mainRuntimeContext.t("同步回复")}</button>` : ""}
                        ${senderKey ? `<button class="mini-btn" type="button" ${jumpAttrs}>${meta?.isExternal ? __mainRuntimeContext.t("检查配置") : __mainRuntimeContext.t("前往查看")}</button>` : ""}
                      </div>
                    </div>
                  `
                  : "";

            return `
              ${timeDividerHtml}
              <div class="group-msg assistant" data-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}">
                <button class="group-msg-avatar-btn" type="button" title="${meta?.isExternal ? __mainRuntimeContext.t("点击编辑「{0}」配置", __mainRuntimeContext.escapeHtml(senderDisplayName)) : __mainRuntimeContext.t("点击切换到「{0}」原生会话页", __mainRuntimeContext.escapeHtml(senderDisplayName))}" ${jumpAttrs}>
                  ${__mainRuntimeContext.renderMemberAvatarNode(state, meta?.acc, senderDisplayName, "", meta?.ext?.kind)}
                </button>
                <div class="group-msg-col">
                  <div class="group-msg-head">
                    <span class="group-msg-name">${__mainRuntimeContext.escapeHtml(senderDisplayName)}</span>
                    ${meta ? `<span class="group-provider-tag">${__mainRuntimeContext.escapeHtml(meta.providerShort)}</span>` : ""}
                    ${msg.autoRoutedChannel ? `<span class="group-auto-pill" title="${__mainRuntimeContext.tHtml("由渠道按剩余额度自动选号")}">${__mainRuntimeContext.tHtml("自动选号")}</span>` : ""}
                    ${stagePill}
                    ${statusPill}
                  </div>
                  <div class="group-bubble assistant ${msg.status === "needs_auth" || msg.status === "waiting_approval" ? "needs-auth" : msg.status === "error" ? "has-error" : ""}">
                    ${bodyContent}
                    ${noteActionsHtml}
                    ${__mainRuntimeContext.renderChatWorkflowActionsHtml(msg.content)}
                    ${groupApprovalCard}
                    ${authCard}
                    ${canContinueCommander || canSummarizeAgain ? `<div class="group-error-ops">
                      ${canContinueCommander ? `<button class="mini-btn primary-text" data-retry-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" data-continue-commander type="button">${__mainRuntimeContext.tHtml("继续指挥")}</button>` : ""}
                      ${canSummarizeAgain ? `<button class="mini-btn" data-retry-msg-id="${__mainRuntimeContext.escapeHtml(msg.id)}" type="button">${__mainRuntimeContext.tHtml("重新汇总")}</button>` : ""}
                    </div>` : ""}
                    ${pinHoverAction}
                  </div>
                </div>
              </div>
            `;
          })
          .join(""));
}

export function renderMobileMessagesTab(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot): string {
  const conflictsHtml = __mainRuntimeContext.renderConflictsHtml(state);
  const q = __mainRuntimeContext.mobileMessagesQuery.trim().toLowerCase();
  const effectiveFilter = __mainRuntimeContext.resolveEffectiveChatFilter(__mainRuntimeContext.buildChatPlatformFilterPills(state));
  const providerMap = new Map(state.providers.map((p) => [p.id, p]));
  const directChatMap = new Map(
    (state.cueDirectChats ?? []).map((c) => [`${c.providerId ?? "cue"}:${c.accountUuid}`, c])
  );

  type ImEntry = {
    id: string;
    pinned: boolean;
    orderRank: number;
    timeMs: number;
    activityMs: number;
    html: string;
  };
  const entries: ImEntry[] = [];
  const canDragMobChatRow = (isPinned: boolean) =>
    !q && state.conflicts.length === 0 && (isPinned || __mainRuntimeContext.desktopChatSortMode === "manual");

  if (effectiveFilter === "all" || effectiveFilter === "group") {
    for (const g of state.groupChats) {
    const memberNames = g.members
      .map((m) => __mainRuntimeContext.resolveMemberMeta(state, m).alias)
      .filter(Boolean)
      .join(" ");
    if (
      q &&
      !g.name.toLowerCase().includes(q) &&
      !memberNames.toLowerCase().includes(q)
    ) {
      continue;
    }
    const active = state.activeGroupId === g.id && __mainRuntimeContext.viewMode === "groups";
    const hasNeedsAuth = __mainRuntimeContext.groupHasNeedsAuth(g);
    const isStreaming = g.messages.some(
      (m) => m.status === "queued" || m.status === "sending" || m.status === "streaming"
    );
    const lastMsg = g.messages[g.messages.length - 1];
    const latestGroupTs = __mainRuntimeContext.latestMessageTimestamp(g.messages);
    const lastSenderName = lastMsg ? __mainRuntimeContext.resolveGroupMessageSenderName(state, lastMsg) : "";
    const preview = lastMsg
      ? lastMsg.status === "needs_auth"
        ? __mainRuntimeContext.t("[待授权] {0}", lastSenderName)
        : lastMsg.role === "user"
          ? __mainRuntimeContext.t("我: {0}", lastMsg.content)
          : lastMsg.status === "queued"
            ? __mainRuntimeContext.t("{0}: 排队等待回复…", lastSenderName)
            : lastMsg.content
              ? `${lastMsg.senderName ? `${lastSenderName}: ` : ""}${lastMsg.content}`
              : lastMsg.media && lastMsg.media.length > 0
                ? __mainRuntimeContext.t("{0}: [附件 {1}]", lastSenderName, lastMsg.media.length)
                : __mainRuntimeContext.t("{0} 正在回复…", lastSenderName)
      : __mainRuntimeContext.t("{0} 位成员 · 点击开始群聊", g.members.length);
    const timeText = latestGroupTs ? __mainRuntimeContext.formatShortTime(latestGroupTs) : "";
    const unread = __mainRuntimeContext.getUnreadCount(__mainRuntimeContext.unreadKeyForGroup(g.id));
    const id = `group:${g.id}`;
    const pinned = __mainRuntimeContext.desktopPinnedIds.has(id);
    const activityMs = Math.max(latestGroupTs, __mainRuntimeContext.chatLastTouchMs[id] ?? 0);

    entries.push({
      id,
      pinned,
      orderRank: 0,
      timeMs: latestGroupTs || g.createdAtMs,
      activityMs,
      html: `
        <div class="wx-chat-row wx-mob-chat-row ${active ? "active" : ""} ${pinned ? "pinned" : ""}" data-select-group-id="${__mainRuntimeContext.escapeHtml(g.id)}" data-chat-entry-id="${__mainRuntimeContext.escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}">
          <div class="wx-chat-avatar wx-group-avatar-wrap">
            ${__mainRuntimeContext.renderGroupAvatarGrid(state, g)}
            ${unread > 0 ? __mainRuntimeContext.renderUnreadBadgeHtml(unread) : hasNeedsAuth ? `<span class="wx-presence-dot offline" title="${__mainRuntimeContext.tHtml("部分成员需重新认证")}">!</span>` : ""}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <span class="wx-chat-name">${__mainRuntimeContext.escapeHtml(g.name)}</span>
              <span class="wx-brand-tag group">${__mainRuntimeContext.tHtml("群({0})", g.members.length)}</span>
              ${isStreaming ? `<span class="loading-status-badge">${__mainRuntimeContext.tHtml("回复中")}</span>` : ""}
              ${timeText ? `<span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview ${hasNeedsAuth ? "warn" : ""}">${__mainRuntimeContext.escapeHtml(preview)}</span>
              <button class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(id)}" title="${pinned ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}" type="button">${pinned ? __mainRuntimeContext.t("已置顶") : __mainRuntimeContext.t("置顶")}</button>
            </div>
          </div>
          ${canDragMobChatRow(pinned) ? `<button class="mob-drag-handle" data-mob-chat-drag-id="${__mainRuntimeContext.escapeHtml(id)}" data-mob-chat-pinned="${pinned ? "1" : "0"}" title="${__mainRuntimeContext.tHtml("长按拖动排序")}" aria-label="${__mainRuntimeContext.tHtml("长按拖动排序")}" type="button">${__mainRuntimeContext.ICON_GRIP_SIX}</button>` : ""}
        </div>
      `,
    });
  }
  }

  for (const acc of state.accounts) {
    if (effectiveFilter !== "all" && effectiveFilter !== acc.providerId) continue;
    const prov = providerMap.get(acc.providerId);
    if (!prov || !prov.enabled) continue;
    if (
      q &&
      !acc.alias.toLowerCase().includes(q) &&
      !prov.name.toLowerCase().includes(q) &&
      !prov.shortName.toLowerCase().includes(q) &&
      !(acc.quotaText ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const directChat = directChatMap.get(`${acc.providerId}:${acc.uuid}`);
    const lastMsg = directChat?.messages[directChat.messages.length - 1];
    const active = __mainRuntimeContext.viewMode === "provider" && __mainRuntimeContext.isSameKey(state.activeAccount, acc);
    const switching = __mainRuntimeContext.isSameKey(__mainRuntimeContext.effectiveSwitchingKey(state), acc);
    const lightweight = __mainRuntimeContext.usesNativeDirectStage(acc);
    const presence = __mainRuntimeContext.resolveAccountPresence(state, acc);
    const quotaState = __mainRuntimeContext.resolveQuotaState(acc);
    const pageError = __mainRuntimeContext.findAccountPageError(state, acc);
    const isAlertSub = presence.state === "offline" || presence.state === "limited";
    const sidebarQuota = __mainRuntimeContext.buildSidebarQuotaSummary(acc, presence, quotaState);
    let preview = lightweight ? __mainRuntimeContext.t("⚡ 轻量原生对话") : __mainRuntimeContext.t("网页隔离会话");
    if (presence.state === "offline") {
      preview = pageError ? __mainRuntimeContext.tBackend(pageError) : __mainRuntimeContext.t("登录态失效，请重登");
    } else if (presence.state === "limited" && !lastMsg) {
      preview = __mainRuntimeContext.t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : "");
    } else if (lastMsg) {
      preview =
        lastMsg.role === "user"
          ? __mainRuntimeContext.t("我: {0}", lastMsg.content)
          : lastMsg.content.trim() ||
            (lastMsg.media && lastMsg.media.length > 0
              ? __mainRuntimeContext.t("[附件 {0}]", lastMsg.media.length)
              : lastMsg.status === "error"
                ? __mainRuntimeContext.t("[失败] {0}", lastMsg.error ? __mainRuntimeContext.tBackend(lastMsg.error) : __mainRuntimeContext.t("发送失败"))
                : __mainRuntimeContext.t("正在回复…"));
    } else if (!sidebarQuota && acc.quotaText) {
      preview = __mainRuntimeContext.tBackend(acc.quotaText);
    } else if (sidebarQuota) {
      preview = lightweight ? __mainRuntimeContext.t("点击开始对话") : __mainRuntimeContext.t("点击打开会话");
    }

    const latestDirectTs = __mainRuntimeContext.latestMessageTimestamp(directChat?.messages);
    const timeText = latestDirectTs ? __mainRuntimeContext.formatShortTime(latestDirectTs) : "";
    const unread = __mainRuntimeContext.getUnreadCount(__mainRuntimeContext.unreadKeyForAccount(acc.providerId, acc.uuid));
    const id = `acc:${acc.providerId}:${acc.uuid}`;
    const pinned = __mainRuntimeContext.desktopPinnedIds.has(id);
    const activityMs = Math.max(latestDirectTs, __mainRuntimeContext.chatLastTouchMs[id] ?? 0);

    entries.push({
      id,
      pinned,
      orderRank: 1,
      timeMs: latestDirectTs || acc.createdAtMs,
      activityMs,
      html: `
        <div class="wx-chat-row wx-mob-chat-row ${active ? "active" : ""} ${pinned ? "pinned" : ""} ${switching ? "switching" : ""} ${presence.state === "limited" ? "is-limited" : ""}" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-switch-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-chat-entry-id="${__mainRuntimeContext.escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}">
          ${(() => {
            const av = __mainRuntimeContext.resolveAccountAvatarUrl(acc);
            return `<div class="wx-chat-avatar ${av ? "has-photo" : ""} ${isAlertSub ? "warn" : ""}">
            ${av ? `<img src="${__mainRuntimeContext.escapeHtml(av)}" alt="" class="wx-avatar-img" draggable="false" data-avatar-fallback="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.computeAvatarText(acc))}" />` : `<span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.computeAvatarText(acc))}</span>`}
            <span class="wx-micro-badge">${__mainRuntimeContext.renderProviderLogo(prov, "wx-micro-logo")}</span>
            ${unread > 0 ? __mainRuntimeContext.renderUnreadBadgeHtml(unread) : __mainRuntimeContext.renderPresencePip(presence)}
          </div>`;
          })()}
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <span class="wx-chat-name">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
              <span class="wx-brand-tag ${lightweight ? "proto" : "web"}">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(prov))}${lightweight ? __mainRuntimeContext.t(" ⚡协议") : __mainRuntimeContext.t(" · 网页")}</span>
              ${timeText ? `<span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview ${presence.state === "limited" ? "limited" : isAlertSub ? "warn" : ""}">${__mainRuntimeContext.escapeHtml(preview)}</span>
              <span class="wx-chat-sub-ops">
                <button class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(id)}" title="${pinned ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}" type="button">${pinned ? __mainRuntimeContext.t("已置顶") : __mainRuntimeContext.t("置顶")}</button>
                ${
                  presence.state === "offline"
                    ? `<button class="wx-mob-del-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" title="${__mainRuntimeContext.tHtml("移除该账号")}" type="button">${__mainRuntimeContext.ICON_TRASH}</button>`
                    : ""
                }
              </span>
            </div>
            ${__mainRuntimeContext.renderSidebarQuotaStrip(acc, sidebarQuota)}
          </div>
          ${canDragMobChatRow(pinned) ? `<button class="mob-drag-handle" data-mob-chat-drag-id="${__mainRuntimeContext.escapeHtml(id)}" data-mob-chat-pinned="${pinned ? "1" : "0"}" title="${__mainRuntimeContext.tHtml("长按拖动排序")}" aria-label="${__mainRuntimeContext.tHtml("长按拖动排序")}" type="button">${__mainRuntimeContext.ICON_GRIP_SIX}</button>` : ""}
        </div>
      `,
    });
  }

  for (const ext of __mainRuntimeContext.getDirectListExternalAgents(state)) {
    if (effectiveFilter !== "all" && effectiveFilter !== "external") continue;
    const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
    if (
      q &&
      !ext.name.toLowerCase().includes(q) &&
      !(ext.model ?? "").toLowerCase().includes(q) &&
      !(ext.command ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const directChat = directChatMap.get(`${pid}:${ext.id}`);
    const lastMsg = directChat?.messages[directChat.messages.length - 1];
    const unread = __mainRuntimeContext.getUnreadCount(__mainRuntimeContext.unreadKeyForAccount(pid, ext.id));
    const preview = lastMsg
      ? lastMsg.role === "user"
        ? __mainRuntimeContext.t("我: {0}", lastMsg.content)
        : lastMsg.content.trim() ||
          (lastMsg.status === "error" ? __mainRuntimeContext.t("[失败] {0}", lastMsg.error ?? __mainRuntimeContext.t("发送失败")) : __mainRuntimeContext.t("正在回复…"))
      : ext.kind === "openai_api"
        ? ext.model || ext.baseUrl || "OpenAI API"
        : `${ext.command} ${ext.args.join(" ")}`.trim() || __mainRuntimeContext.t("本地 CLI");
    const latestDirectTs = __mainRuntimeContext.latestMessageTimestamp(directChat?.messages);
    const timeText = latestDirectTs ? __mainRuntimeContext.formatShortTime(latestDirectTs) : "";
    const id = `ext:${ext.id}`;
    const legacyId = `ext:${pid}:${ext.id}`;
    const pinned = __mainRuntimeContext.desktopPinnedIds.has(id) || __mainRuntimeContext.desktopPinnedIds.has(legacyId);
    const activityMs = Math.max(
      latestDirectTs,
      __mainRuntimeContext.chatLastTouchMs[id] ?? 0,
      __mainRuntimeContext.chatLastTouchMs[legacyId] ?? 0
    );

    entries.push({
      id,
      pinned,
      orderRank: 2,
      timeMs: latestDirectTs || ext.createdAtMs,
      activityMs,
      html: `
        <div class="wx-chat-row wx-mob-chat-row ${pinned ? "pinned" : ""}" data-mobile-ext-chat-id="${__mainRuntimeContext.escapeHtml(ext.id)}" data-chat-entry-id="${__mainRuntimeContext.escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}">
          <div class="wx-chat-avatar wx-ext-avatar">
            <span>${__mainRuntimeContext.escapeHtml(Array.from(ext.name.trim())[0] || "A")}</span>
            ${__mainRuntimeContext.renderUnreadBadgeHtml(unread)}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <span class="wx-chat-name">${__mainRuntimeContext.escapeHtml(ext.name)}</span>
              <span class="wx-brand-tag ext">${ext.kind === "openai_api" ? "API" : "CLI"}</span>
              ${__mainRuntimeContext.renderExternalAgentLocationBadges(state, ext)}
              ${timeText ? `<span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview">${__mainRuntimeContext.escapeHtml(preview)}</span>
              <button class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(id)}" title="${pinned ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}" type="button">${pinned ? __mainRuntimeContext.t("已置顶") : __mainRuntimeContext.t("置顶")}</button>
            </div>
          </div>
          ${canDragMobChatRow(pinned) ? `<button class="mob-drag-handle" data-mob-chat-drag-id="${__mainRuntimeContext.escapeHtml(id)}" data-mob-chat-pinned="${pinned ? "1" : "0"}" title="${__mainRuntimeContext.tHtml("长按拖动排序")}" aria-label="${__mainRuntimeContext.tHtml("长按拖动排序")}" type="button">${__mainRuntimeContext.ICON_GRIP_SIX}</button>` : ""}
        </div>
      `,
    });
  }

  __mainRuntimeContext.sortChatEntries(entries);

  const mobSearchHits = q
    ? __mainRuntimeContext.searchAllMessages(state, __mainRuntimeContext.mobileMessagesQuery).filter((h) =>
        __mainRuntimeContext.matchesChatFilterForHit(h, effectiveFilter)
      )
    : [];
  const mobHitsHtml =
    mobSearchHits.length > 0
      ? `
        <div class="wx-search-hits-section">
          <div class="wx-search-hits-title">${__mainRuntimeContext.tHtml("聊天记录 ({0})", mobSearchHits.length)}</div>
          ${mobSearchHits
            .map((h) => {
              const attrs =
                h.kind === "group"
                  ? `data-jump-hit-group="${__mainRuntimeContext.escapeHtml(h.groupId!)}" data-jump-msg-id="${__mainRuntimeContext.escapeHtml(h.msgId)}"`
                  : `data-jump-hit-provider="${__mainRuntimeContext.escapeHtml(h.providerId!)}" data-jump-hit-uuid="${__mainRuntimeContext.escapeHtml(h.accountUuid!)}" data-jump-hit-topic="${__mainRuntimeContext.escapeHtml(h.topicId ?? "")}" data-jump-msg-id="${__mainRuntimeContext.escapeHtml(h.msgId)}"`;
              return `
                <button class="wx-search-hit-row" ${attrs} type="button">
                  <div class="wx-search-hit-top">
                    <span class="wx-search-hit-name">${__mainRuntimeContext.escapeHtml(h.title)}</span>
                    <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(h.badge)}</span>
                    <span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatShortTime(h.createdAtMs))}</span>
                  </div>
                  <div class="wx-search-hit-snippet">${__mainRuntimeContext.escapeHtml(h.snippet)}</div>
                </button>
              `;
            })
            .join("")}
        </div>
      `
      : "";

  const bodyHtml =
    entries.length === 0 && mobSearchHits.length === 0
      ? effectiveFilter !== "all"
        ? (() => {
            const filterProv = providerMap.get(effectiveFilter);
            return `
        <div class="empty-list">
          <div class="empty-icon-circle">${__mainRuntimeContext.ICON_GROUP}</div>
          <div>${__mainRuntimeContext.tHtml("当前分类下暂无匹配会话")}</div>
          <div>${q ? __mainRuntimeContext.t("尝试切换为全部或更换关键词") : __mainRuntimeContext.t("点击下方按钮切回全部会话")}</div>
          <div class="im-empty-actions">
            ${filterProv && filterProv.enabled && !__mainRuntimeContext.isUnsupportedProvider(filterProv) ? `<button class="btn primary" data-quick-add-provider="${__mainRuntimeContext.escapeHtml(filterProv.id)}" type="button">${__mainRuntimeContext.tHtml("新增 {0} 账号", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(filterProv)))}</button>` : ""}
            <button class="btn ${filterProv && filterProv.enabled && !__mainRuntimeContext.isUnsupportedProvider(filterProv) ? "" : "primary"}" data-chat-filter="all" type="button">${__mainRuntimeContext.tHtml("查看全部会话")}</button>
          </div>
        </div>
      `;
          })()
        : `
        <div class="empty-list">
          <div class="empty-icon-circle">${__mainRuntimeContext.ICON_GROUP}</div>
          <div>${q ? __mainRuntimeContext.t("未找到匹配的对话或聊天记录") : __mainRuntimeContext.t("暂无对话与账号")}</div>
          <div>${q ? __mainRuntimeContext.t("换个关键词试试") : __mainRuntimeContext.t("点击右上角 + 新增 AI 账号或发起多账号群聊")}</div>
          <div class="im-empty-actions">
            <button id="mobile-goto-contacts-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("前往联系人")}</button>
            <button id="create-group-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("+ 发起群聊")}</button>
          </div>
        </div>
      `
      : `<div class="im-chat-list wx-mob-chat-list">${entries.map((e) => e.html).join("")}${mobHitsHtml}</div>`;

  return `
    <div class="mobile-im-header wx-mob-header">
      <div class="mobile-im-title">${__mainRuntimeContext.tHtml("叠号")}</div>
      <div class="mobile-im-header-actions">
        <button id="mobile-chat-sort-toggle-btn" class="ghost-icon-btn mobile-sort-btn ${__mainRuntimeContext.desktopChatSortMode === "recent" ? "active" : ""}" data-chat-sort-toggle="1" type="button" title="${__mainRuntimeContext.desktopChatSortMode === "recent" ? __mainRuntimeContext.tHtml("当前：新消息置前（点击切回固定顺序）") : __mainRuntimeContext.tHtml("当前：固定顺序，可拖动排序（点击切为新消息置前）")}" aria-label="${__mainRuntimeContext.tHtml("消息列表排序")}">${__mainRuntimeContext.ICON_SORT}<span>${__mainRuntimeContext.desktopChatSortMode === "recent" ? __mainRuntimeContext.tHtml("最近") : __mainRuntimeContext.tHtml("固定")}</span></button>
        <button id="mobile-quick-menu-btn" class="ghost-icon-btn mobile-plus-btn" type="button" title="${__mainRuntimeContext.tHtml("快捷菜单")}" aria-label="${__mainRuntimeContext.tHtml("快捷菜单")}">${__mainRuntimeContext.ICON_PLUS}</button>
      </div>
      ${__mainRuntimeContext.renderMobileQuickMenu(state)}
    </div>
    <div class="mobile-search-bar wx-mob-search-bar">
      <span class="mobile-search-icon">${__mainRuntimeContext.ICON_SEARCH}</span>
      <input id="mobile-messages-search" class="mobile-search-input" type="search" placeholder="${__mainRuntimeContext.tHtml("搜索对话、账号或群聊")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.mobileMessagesQuery)}" />
      ${__mainRuntimeContext.mobileMessagesQuery ? `<button id="mobile-messages-search-clear" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("清空")}</button>` : ""}
    </div>
    ${__mainRuntimeContext.renderChatPlatformFilterBar(state, "mobile")}
    ${conflictsHtml}
    <div class="mobile-im-scroll">${bodyHtml}</div>
  `;
}

export function renderDesktopChatsTab(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot, query: string): string {
  const providerMap = new Map(state.providers.map((p) => [p.id, p]));
  const directChatMap = new Map<string, CueDirectChatRecord>();
  for (const dc of state.cueDirectChats ?? []) {
    directChatMap.set(`${dc.providerId ?? "cue"}:${dc.accountUuid}`, dc);
  }
  const q = query.trim().toLowerCase();
  const effectiveFilter = __mainRuntimeContext.resolveEffectiveChatFilter(__mainRuntimeContext.buildChatPlatformFilterPills(state));

  type ChatEntry = {
    id: string;
    pinned: boolean;
    active: boolean;
    orderRank: number;
    timeMs: number;
    activityMs: number;
    html: string;
  };

  const entries: ChatEntry[] = [];
  const canDragChatRow = (isPinned: boolean) =>
    !q && (isPinned || __mainRuntimeContext.desktopChatSortMode === "manual");

  if (effectiveFilter === "all" || effectiveFilter === "group") {
    for (const g of state.groupChats) {
    const memberNames = g.members
      .map((m) => __mainRuntimeContext.resolveMemberMeta(state, m).alias)
      .join(" ");
    if (
      q &&
      !g.name.toLowerCase().includes(q) &&
      !memberNames.toLowerCase().includes(q)
    ) {
      continue;
    }
    const lastMsg = g.messages[g.messages.length - 1];
    const latestGroupTs = __mainRuntimeContext.latestMessageTimestamp(g.messages);
    const lastTs = latestGroupTs || (lastMsg?.createdAtMs ?? g.createdAtMs);
    const rawPreview = lastMsg
      ? lastMsg.content.trim()
        ? `${lastMsg.senderName || (lastMsg.role === "user" ? __mainRuntimeContext.t("我") : "AI")}: ${lastMsg.content.trim()}`
        : lastMsg.media && lastMsg.media.length > 0
          ? __mainRuntimeContext.t("{0}: [附件 {1}]", lastMsg.senderName || "AI", lastMsg.media.length)
          : __mainRuntimeContext.t("{0} 位成员协同", g.members.length)
      : __mainRuntimeContext.t("{0} 个 AI 成员 · 点击进入协同", g.members.length);
    const active = __mainRuntimeContext.viewMode === "groups" && state.activeGroupId === g.id;
    const needsAuth = __mainRuntimeContext.groupHasNeedsAuth(g);
    const id = `group:${g.id}`;
    const pinned = __mainRuntimeContext.desktopPinnedIds.has(id);
    const unread = __mainRuntimeContext.getUnreadCount(__mainRuntimeContext.unreadKeyForGroup(g.id));
    const activityMs = Math.max(latestGroupTs, __mainRuntimeContext.chatLastTouchMs[id] ?? 0);

    entries.push({
      id,
      pinned,
      active,
      orderRank: 0,
      timeMs: lastTs,
      activityMs,
      html: `
        <div class="wx-chat-row ${active ? "active" : ""} ${pinned ? "pinned" : ""}" data-select-group-id="${__mainRuntimeContext.escapeHtml(g.id)}" data-chat-entry-id="${__mainRuntimeContext.escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}" ${canDragChatRow(pinned) ? `draggable="true"` : ""}>
          <div class="wx-chat-avatar wx-group-avatar-wrap">
            ${__mainRuntimeContext.renderGroupAvatarGrid(state, g)}
            ${unread > 0 ? __mainRuntimeContext.renderUnreadBadgeHtml(unread) : needsAuth ? `<span class="wx-presence-dot offline" title="${__mainRuntimeContext.tHtml("部分成员需重新认证")}">!</span>` : ""}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <span class="wx-chat-name">${__mainRuntimeContext.escapeHtml(g.name)}</span>
              <span class="wx-brand-tag group">${__mainRuntimeContext.tHtml("群({0})", g.members.length)}</span>
              <span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatShortTime(lastTs))}</span>
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview">${__mainRuntimeContext.escapeHtml(rawPreview)}</span>
              <button class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(id)}" title="${pinned ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}" type="button">${pinned ? __mainRuntimeContext.t("已置顶") : __mainRuntimeContext.t("置顶")}</button>
            </div>
          </div>
        </div>
      `,
    });
  }
  }

  for (const acc of state.accounts) {
    if (effectiveFilter !== "all" && effectiveFilter !== acc.providerId) continue;
    const prov = providerMap.get(acc.providerId);
    if (!prov || !prov.enabled) continue;
    const directChat = directChatMap.get(`${acc.providerId}:${acc.uuid}`);
    const lastDirect = directChat?.messages[directChat.messages.length - 1];
    const pageError = __mainRuntimeContext.findAccountPageError(state, acc);
    const quotaState = __mainRuntimeContext.resolveQuotaState(acc);
    if (
      q &&
      !acc.alias.toLowerCase().includes(q) &&
      !prov.name.toLowerCase().includes(q) &&
      !prov.shortName.toLowerCase().includes(q) &&
      !(acc.proxyUrl ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const active = __mainRuntimeContext.viewMode === "provider" && __mainRuntimeContext.isSameKey(state.activeAccount, acc);
    const switching = __mainRuntimeContext.isSameKey(__mainRuntimeContext.effectiveSwitchingKey(state), acc);
    const lightweight = __mainRuntimeContext.usesNativeDirectStage(acc);
    const presence = __mainRuntimeContext.resolveAccountPresence(state, acc);
    const sidebarQuota = __mainRuntimeContext.buildSidebarQuotaSummary(acc, presence, quotaState);
    const id = `acc:${acc.providerId}:${acc.uuid}`;
    const pinned = __mainRuntimeContext.desktopPinnedIds.has(id);
    const isAlertSub = presence.state === "offline" || presence.state === "limited";
    let preview = lightweight ? __mainRuntimeContext.t("⚡ 轻量原生对话") : __mainRuntimeContext.t("网页隔离会话");
    if (presence.state === "offline") {
      preview = pageError ? __mainRuntimeContext.tBackend(pageError) : __mainRuntimeContext.t("登录态失效，请重登");
    } else if (presence.state === "limited" && !lastDirect) {
      preview = __mainRuntimeContext.t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : "");
    } else if (lastDirect) {
      preview = lastDirect.content.trim()
        ? `${lastDirect.role === "user" ? __mainRuntimeContext.t("我: ") : ""}${lastDirect.content.trim()}`
        : __mainRuntimeContext.t("[附件 {0}]", lastDirect.media?.length ?? 1);
    } else if (!sidebarQuota && acc.quotaText) {
      preview = __mainRuntimeContext.tBackend(acc.quotaText);
    } else if (sidebarQuota) {
      preview = lightweight ? __mainRuntimeContext.t("点击开始对话") : __mainRuntimeContext.t("点击打开会话");
    }
    const latestDirectTs = __mainRuntimeContext.latestMessageTimestamp(directChat?.messages);
    const timeMs = latestDirectTs || acc.createdAtMs;
    const timeText = latestDirectTs ? __mainRuntimeContext.formatShortTime(latestDirectTs) : "";
    const unread = __mainRuntimeContext.getUnreadCount(__mainRuntimeContext.unreadKeyForAccount(acc.providerId, acc.uuid));
    const activityMs = Math.max(latestDirectTs, __mainRuntimeContext.chatLastTouchMs[id] ?? 0);

    entries.push({
      id,
      pinned,
      active,
      orderRank: 1,
      timeMs,
      activityMs,
      html: `
        <div class="wx-chat-row ${active ? "active" : ""} ${switching ? "switching" : ""} ${pinned ? "pinned" : ""} ${presence.state === "limited" ? "is-limited" : ""}" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-switch-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-chat-entry-id="${__mainRuntimeContext.escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}" ${canDragChatRow(pinned) ? `draggable="true"` : ""}>
          ${(() => {
            const av = __mainRuntimeContext.resolveAccountAvatarUrl(acc);
            return `<div class="wx-chat-avatar ${av ? "has-photo" : ""} ${isAlertSub ? "warn" : ""}">
            ${av ? `<img src="${__mainRuntimeContext.escapeHtml(av)}" alt="" class="wx-avatar-img" data-avatar-fallback="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.computeAvatarText(acc))}" />` : `<span>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.computeAvatarText(acc))}</span>`}
            <span class="wx-micro-badge">${__mainRuntimeContext.renderProviderLogo(prov, "wx-micro-logo")}</span>
            ${unread > 0 ? __mainRuntimeContext.renderUnreadBadgeHtml(unread) : __mainRuntimeContext.renderPresencePip(presence)}
          </div>`;
          })()}
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <span class="wx-chat-name">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
              <span class="wx-brand-tag ${lightweight ? "proto" : "web"}">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(prov))}${lightweight ? __mainRuntimeContext.t(" ⚡协议") : __mainRuntimeContext.t(" · 网页")}</span>
              ${timeText ? `<span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview ${presence.state === "limited" ? "limited" : isAlertSub ? "warn" : ""}">${__mainRuntimeContext.escapeHtml(preview)}</span>
              <span class="wx-chat-sub-ops">
                <button class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(id)}" title="${pinned ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}" type="button">${pinned ? __mainRuntimeContext.t("已置顶") : __mainRuntimeContext.t("置顶")}</button>
                <button class="wx-chat-del-btn ${presence.state === "offline" ? "always-show" : ""}" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" title="${__mainRuntimeContext.tHtml("移除该账号")}" type="button">${__mainRuntimeContext.ICON_TRASH}</button>
              </span>
            </div>
            ${__mainRuntimeContext.renderSidebarQuotaStrip(acc, sidebarQuota)}
          </div>
        </div>
      `,
    });
  }

  for (const ext of __mainRuntimeContext.getDirectListExternalAgents(state)) {
    if (effectiveFilter !== "all" && effectiveFilter !== "external") continue;
    const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
    if (
      q &&
      !ext.name.toLowerCase().includes(q) &&
      !(ext.model || "").toLowerCase().includes(q) &&
      !(ext.command || "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const directChat = directChatMap.get(`${pid}:${ext.id}`);
    const lastDirect = directChat?.messages[directChat.messages.length - 1];
    const active =
      __mainRuntimeContext.viewMode === "provider" &&
      state.activeAccount?.providerId === pid &&
      state.activeAccount?.uuid === ext.id;
    const id = `ext:${ext.id}`;
    const pinned = __mainRuntimeContext.desktopPinnedIds.has(id);
    const preview = lastDirect?.content.trim()
      ? `${lastDirect.role === "user" ? __mainRuntimeContext.t("我: ") : ""}${lastDirect.content.trim()}`
      : ext.kind === "openai_api"
        ? ext.model || ext.baseUrl || "OpenAI API"
        : [ext.command, ...ext.args].join(" ") || __mainRuntimeContext.t("本地 CLI");
    const latestDirectTs = __mainRuntimeContext.latestMessageTimestamp(directChat?.messages);
    const timeMs = latestDirectTs || ext.createdAtMs;
    const timeText = latestDirectTs ? __mainRuntimeContext.formatShortTime(latestDirectTs) : "";
    const activityMs = Math.max(latestDirectTs, __mainRuntimeContext.chatLastTouchMs[id] ?? 0);
    const unread = __mainRuntimeContext.getUnreadCount(__mainRuntimeContext.unreadKeyForAccount(pid, ext.id));

    entries.push({
      id,
      pinned,
      active,
      orderRank: 2,
      timeMs,
      activityMs,
      html: `
        <div class="wx-chat-row ${active ? "active" : ""} ${pinned ? "pinned" : ""}" data-desktop-ext-id="${__mainRuntimeContext.escapeHtml(ext.id)}" data-chat-entry-id="${__mainRuntimeContext.escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}" ${canDragChatRow(pinned) ? `draggable="true"` : ""}>
          <div class="wx-chat-avatar wx-ext-avatar">
            <span>${__mainRuntimeContext.escapeHtml(Array.from(ext.name.trim())[0] || "A")}</span>
            ${active ? `<span class="wx-online-pip"></span>` : ""}
            ${__mainRuntimeContext.renderUnreadBadgeHtml(unread)}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <span class="wx-chat-name">${__mainRuntimeContext.escapeHtml(ext.name)}</span>
              <span class="wx-brand-tag ext">${ext.kind === "openai_api" ? "API" : "CLI"}</span>
              ${__mainRuntimeContext.renderExternalAgentLocationBadges(state, ext)}
              ${timeText ? `<span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview">${__mainRuntimeContext.escapeHtml(preview)}</span>
              <button class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${__mainRuntimeContext.escapeHtml(id)}" title="${pinned ? __mainRuntimeContext.t("取消置顶") : __mainRuntimeContext.t("置顶会话")}" type="button">${pinned ? __mainRuntimeContext.t("已置顶") : __mainRuntimeContext.t("置顶")}</button>
            </div>
          </div>
        </div>
      `,
    });
  }

  __mainRuntimeContext.sortChatEntries(entries);

  const searchHits = q
    ? __mainRuntimeContext.searchAllMessages(state, query).filter((h) => __mainRuntimeContext.matchesChatFilterForHit(h, effectiveFilter))
    : [];
  const hitsHtml =
    searchHits.length > 0
      ? `
        <div class="wx-search-hits-section">
          <div class="wx-search-hits-title">${__mainRuntimeContext.tHtml("聊天记录 ({0})", searchHits.length)}</div>
          ${searchHits
            .map((h) => {
              const attrs =
                h.kind === "group"
                  ? `data-jump-hit-group="${__mainRuntimeContext.escapeHtml(h.groupId!)}" data-jump-msg-id="${__mainRuntimeContext.escapeHtml(h.msgId)}"`
                  : `data-jump-hit-provider="${__mainRuntimeContext.escapeHtml(h.providerId!)}" data-jump-hit-uuid="${__mainRuntimeContext.escapeHtml(h.accountUuid!)}" data-jump-hit-topic="${__mainRuntimeContext.escapeHtml(h.topicId ?? "")}" data-jump-msg-id="${__mainRuntimeContext.escapeHtml(h.msgId)}"`;
              return `
                <button class="wx-search-hit-row" ${attrs} type="button">
                  <div class="wx-search-hit-top">
                    <span class="wx-search-hit-name">${__mainRuntimeContext.escapeHtml(h.title)}</span>
                    <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(h.badge)}</span>
                    <span class="wx-chat-time">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.formatShortTime(h.createdAtMs))}</span>
                  </div>
                  <div class="wx-search-hit-snippet">${__mainRuntimeContext.escapeHtml(h.snippet)}</div>
                </button>
              `;
            })
            .join("")}
        </div>
      `
      : "";

  if (entries.length === 0 && searchHits.length === 0) {
    if (effectiveFilter !== "all") {
      const filterProv = providerMap.get(effectiveFilter);
      return `
        <div class="wx-empty-col">
          <div class="wx-empty-text">${__mainRuntimeContext.tHtml("当前分类下暂无匹配会话")}</div>
          <div class="wx-empty-actions">
            ${filterProv && filterProv.enabled && !__mainRuntimeContext.isUnsupportedProvider(filterProv) ? `<button class="wx-pill-btn primary" data-desktop-quick-add="${__mainRuntimeContext.escapeHtml(filterProv.id)}" type="button">${__mainRuntimeContext.tHtml("新增 {0} 账号", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(filterProv)))}</button>` : ""}
            <button class="wx-pill-btn ${filterProv && filterProv.enabled && !__mainRuntimeContext.isUnsupportedProvider(filterProv) ? "" : "primary"}" data-chat-filter="all" type="button">${__mainRuntimeContext.tHtml("查看全部会话")}</button>
          </div>
        </div>
      `;
    }
    return `
      <div class="wx-empty-col">
        <div class="wx-empty-text">${q ? __mainRuntimeContext.t("未找到匹配的会话或聊天记录") : __mainRuntimeContext.t("暂无账号或群聊")}</div>
        <div class="wx-empty-actions">
          <button class="wx-pill-btn primary" data-desktop-quick-action="create-group" type="button">${__mainRuntimeContext.tHtml("+ 发起群聊")}</button>
          <button class="wx-pill-btn" data-desktop-quick-add="cue" type="button">${__mainRuntimeContext.tHtml("+ 添加账号")}</button>
        </div>
      </div>
    `;
  }

  return `<div class="wx-chat-list">${entries.map((e) => e.html).join("")}${hitsHtml}</div>`;
}

export function renderMobileMeTab(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot): string {
  const hasUpdate = Boolean(__mainRuntimeContext.updateState.result?.hasUpdate);
  const supportsPool = __mainRuntimeContext.supportsAccountProxy(state.platform);
  const poolCount = (state.proxyPools ?? []).length;
  const extCount = (state.externalAgents ?? []).length;

  return `
    <div class="mobile-im-header wx-mob-header">
      <div class="mobile-im-title">${__mainRuntimeContext.tHtml("我")}</div>
    </div>
    <div class="mobile-im-scroll">
      <div class="me-scroll-content">
        ${(() => {
          const acct = state.cloudAccount;
          const loggedIn = Boolean(acct?.loggedIn);
          const acctName = acct?.username?.trim() || "";
          const initial = acctName ? acctName[0].toUpperCase() : "D";
          const isPro = __mainRuntimeContext.isEffectiveAccountPro(state);
          const showProUi = __mainRuntimeContext.shouldShowProAccountUi(state);
          const expMs = acct?.planExpiresAtMs || __mainRuntimeContext.proLicenseStatus?.expiresAtMs || 0;
          const expLabel = __mainRuntimeContext.formatAccountExpiryLabel(expMs);
          if (!loggedIn) {
            return `
              <button id="open-account-btn" class="me-profile-card is-clickable" type="button">
                ${__mainRuntimeContext.renderAppLogoSvg("me-profile-logo")}
                <div class="me-profile-meta">
                  <div class="me-profile-name">${__mainRuntimeContext.tHtml("登录 / 注册叠号账号")}</div>
                  <div class="me-profile-sub">${__mainRuntimeContext.tHtml(showProUi ? "{0} 个账号 · {1} 个群聊 · 多端同步与会员权益" : "{0} 个账号 · {1} 个群聊 · 多端云同步与设备管理", state.accounts.length, state.groupChats.length)}</div>
                </div>
                <span class="me-login-cta">${__mainRuntimeContext.tHtml("登录")}</span>
              </button>
            `;
          }
          return `
            <button id="open-account-btn" class="me-profile-card is-clickable" type="button">
              <div class="me-profile-avatar">${__mainRuntimeContext.escapeHtml(initial)}</div>
              <div class="me-profile-meta">
                <div class="me-profile-title-row">
                  <span class="me-profile-name">${__mainRuntimeContext.escapeHtml(acctName)}</span>
                  ${
                    showProUi
                      ? `<span class="account-pro-badge ${isPro ? "is-pro" : "is-free"}">${isPro ? "PRO" : __mainRuntimeContext.tHtml("免费版")}</span>`
                      : ""
                  }
                </div>
                <div class="me-profile-sub">${
                  showProUi && isPro && expLabel
                    ? __mainRuntimeContext.tHtml("Pro 到期：{0} · {1} 个 AI 账号", expLabel, state.accounts.length)
                    : __mainRuntimeContext.tHtml("{0} · {1} 个账号 · {2} 个群聊", acct?.isOfficial ? __mainRuntimeContext.t("官方服务") : __mainRuntimeContext.t("自建服务"), state.accounts.length, state.groupChats.length)
                }</div>
              </div>
              <span class="me-cell-arrow">›</span>
            </button>
          `;
        })()}

        <div class="me-section-title">${__mainRuntimeContext.tHtml("账号与协作")}</div>
        <div class="me-section">
          <button id="open-dashboard-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_DASHBOARD}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("额度与登录态看板")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("剩余额度、Cookie 有效期总览与一键切换")}</span>
            </span>
            ${__mainRuntimeContext.collectDashboardAlertItems(state).length > 0 ? `<span class="me-update-badge">${__mainRuntimeContext.tHtml("{0} 提醒", __mainRuntimeContext.collectDashboardAlertItems(state).length)}</span>` : ""}
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-custom-provider-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_PLUS}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("自定义隔离网页站点")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("添加 ChatGPT / Claude / Gemini 或任意 AI 网站")}</span>
            </span>
            <span class="me-cell-val">${(state.customProviders ?? []).length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-notes-mobile-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_NOTEBOOK_SM}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("全局笔记本")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("Markdown 备忘、AI 回复摘录与云同步")}</span>
            </span>
            <span class="me-cell-val">${(state.notes ?? []).length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-prompt-templates-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_TEMPLATE}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("Prompt 快捷指令模板")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("在对话输入 / 快速调用常用提示词")}</span>
            </span>
            <span class="me-cell-val">${(state.promptTemplates ?? []).length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="sync-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_SYNC}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("多端加密同步")}</span>
              <span class="me-cell-sub">${(() => {
                const syncInd = __mainRuntimeContext.getCloudSyncIndicator(state);
                return syncInd
                  ? __mainRuntimeContext.escapeHtml(syncInd.subtitle)
                  : __mainRuntimeContext.tHtml("自建实时同步 / WebDAV / 局域网");
              })()}</span>
            </span>
            ${(() => {
              const syncInd = __mainRuntimeContext.getCloudSyncIndicator(state);
              return syncInd
                ? `<span class="self-hosted-badge ${syncInd.badgeClass}">${__mainRuntimeContext.escapeHtml(syncInd.badgeText)}</span>`
                : "";
            })()}
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-brain-mobile-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_BRAIN}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("本机内置大脑")}</span>
              <span class="me-cell-sub">${(() => {
                const summary = __mainRuntimeContext.getConfiguredLocalBrainSummary(state);
                return summary
                  ? __mainRuntimeContext.escapeHtml(summary)
                  : __mainRuntimeContext.tHtml("仅当前手机生效，不覆盖电脑端大脑");
              })()}</span>
            </span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="manage-external-agents-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_USER_PLUS}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("API / CLI 外部成员")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("OpenAI 兼容接口成员管理")}</span>
            </span>
            <span class="me-cell-val">${extCount}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="create-group-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_GROUP}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("发起多账号群聊")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("多模型并行 / 评审 / A2A 接力")}</span>
            </span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button class="me-cell" type="button" data-open-broadcast-settings>
            <span class="me-cell-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg></span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("一键群发")}</span>
              <span class="me-cell-sub">${__mainRuntimeContext.tHtml("同时向指定渠道已登录账号发送消息")}</span>
            </span>
            <span class="me-cell-val">${state.accounts.filter((a) => __mainRuntimeContext.BROADCAST_PROTOCOL_PROVIDERS.includes(a.providerId) && a.authState === "authenticated").length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          ${
            supportsPool
              ? `
                <button id="proxy-pool-btn" class="me-cell" type="button">
                  <span class="me-cell-icon">${__mainRuntimeContext.ICON_PROXY_STATUS}</span>
                  <span class="me-cell-main">
                    <span class="me-cell-label">${__mainRuntimeContext.tHtml("代理池管理")}</span>
                    <span class="me-cell-sub">${__mainRuntimeContext.tHtml("为协议请求与账号分配代理池")}</span>
                  </span>
                  <span class="me-cell-val">${poolCount}</span>
                  <span class="me-cell-arrow">›</span>
                </button>
              `
              : ""
          }
        </div>

        <div class="me-section-title">${__mainRuntimeContext.tHtml("偏好与系统")}</div>
        <div class="me-section">
          <button id="settings-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_SETTINGS}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("应用设置")}</span>
              <span class="me-cell-sub">${supportsPool ? __mainRuntimeContext.t("自动审批 · 协议直连 · 代理池") : __mainRuntimeContext.t("自动审批 · 协议直连")}</span>
            </span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="theme-toggle-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.themeIcon(__mainRuntimeContext.themeMode)}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("外观主题")}</span>
            </span>
            <span class="me-cell-val">${__mainRuntimeContext.themeLabel(__mainRuntimeContext.themeMode)}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="check-update-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${__mainRuntimeContext.ICON_UPDATE}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${__mainRuntimeContext.tHtml("检查更新")}</span>
            </span>
            ${hasUpdate ? `<span class="me-update-badge">v${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.updateState.result!.latestVersion)}</span>` : ""}
            <span class="me-cell-arrow">›</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderAccountRowHtml(__mainRuntimeContext: MainRuntimeContext,
  state: ManagerSnapshot,
  acc: AccountRecord,
  idx: number,
  totalCount: number,
  isMobile: boolean,
  canReorder: boolean,
  supportsProxy: boolean,
  supportsCookieCopy: boolean
): string {
  const switchingKey = __mainRuntimeContext.effectiveSwitchingKey(state);
  const switching = __mainRuntimeContext.isSameKey(switchingKey, acc);
  const active = !switching && __mainRuntimeContext.isSameKey(state.activeAccount, acc);
  const avatarText = __mainRuntimeContext.computeAvatarText(acc);
  const isCustomAcc = __mainRuntimeContext.isCustomProviderId(acc.providerId);
  const isLoggedOut = !isCustomAcc && acc.authState === "logged_out";
  const pageError = isLoggedOut ? null : __mainRuntimeContext.findAccountPageError(state, acc);
  const hasPageError = Boolean(pageError);
  const hasDetail = !isLoggedOut && !hasPageError && Boolean(acc.quotaDetail);
  const cookieInfo = isLoggedOut || hasPageError ? null : __mainRuntimeContext.formatCookieExpiry(acc);

  const quotaState =
    isLoggedOut || hasPageError
      ? { status: "normal" as QuotaStatus, label: "", extraDepleted: false }
      : __mainRuntimeContext.resolveQuotaState(acc);
  const {
    status: alertStatus,
    label: alertLabel,
    extraDepleted,
  } = quotaState;

  const isMac = navigator.userAgent.includes("Mac");
  const shortcutHint =
    !isMobile && idx < 9
      ? `<span class="shortcut-pill" title="${__mainRuntimeContext.tHtml("快捷切号")}">${isMac ? "⌘" : "^"}${idx + 1}</span>`
      : "";
  const boundPool = acc.proxyPoolId
    ? (state.proxyPools ?? []).find((p) => p.id === acc.proxyPoolId)
    : undefined;
  const hasConfiguredProxy = Boolean(boundPool || acc.proxyUrl);
  const health = __mainRuntimeContext.proxyHealthMap.get(__mainRuntimeContext.proxyHealthKey(acc.providerId, acc.uuid));
  let proxyBadgeHtml = "";
  if (supportsProxy) {
    if (!hasConfiguredProxy) {
      proxyBadgeHtml = `<span class="proxy-status-icon is-system" title="${__mainRuntimeContext.tHtml("未配置独立代理（使用系统网络）")}">${__mainRuntimeContext.ICON_PROXY_STATUS}</span>`;
    } else if (!health) {
      const label = boundPool ? __mainRuntimeContext.t("代理池「{0}」检测中…", boundPool.name) : __mainRuntimeContext.t("独立代理检测中… ({0})", acc.proxyUrl);
      proxyBadgeHtml = `<span class="proxy-status-icon is-pending" title="${__mainRuntimeContext.escapeHtml(label)}">${__mainRuntimeContext.ICON_PROXY_STATUS}</span>`;
    } else if (health.ok) {
      const msText = typeof health.latencyMs === "number" ? `${health.latencyMs}ms` : __mainRuntimeContext.t("已连通");
      const label = boundPool
        ? `${health.message}`
        : __mainRuntimeContext.t("代理正常 · {0} ({1})", msText, acc.proxyUrl);
      proxyBadgeHtml = `<span class="proxy-status-icon is-ok" title="${__mainRuntimeContext.escapeHtml(label)}">${__mainRuntimeContext.ICON_PROXY_STATUS}</span>`;
    } else {
      const label = boundPool ? health.message : __mainRuntimeContext.t("代理异常 · {0} ({1})", health.message, acc.proxyUrl);
      proxyBadgeHtml = `<span class="proxy-status-icon is-err" title="${__mainRuntimeContext.escapeHtml(label)}">${__mainRuntimeContext.ICON_PROXY_STATUS}</span>`;
    }
  }
  const shortTimezone = acc.timezone ? (acc.timezone.split("/").pop() ?? acc.timezone) : "";
  const timezoneBadgeHtml = acc.timezone
    ? `<span class="proxy-pill tz-pill" title="${__mainRuntimeContext.tHtml("时区：{0}", __mainRuntimeContext.escapeHtml(acc.timezone))}">${__mainRuntimeContext.escapeHtml(shortTimezone)}</span>`
    : "";
  const alertBadgeHtml = switching
    ? `<span class="loading-status-badge">${__mainRuntimeContext.tHtml("加载中…")}</span>`
    : isLoggedOut
      ? `<span class="auth-status-badge">${__mainRuntimeContext.tHtml("未登录")}</span>`
      : hasPageError
        ? `<span class="auth-status-badge error">${__mainRuntimeContext.tHtml("状态异常")}</span>`
        : alertStatus !== "normal"
          ? `<span class="quota-warning-badge ${alertStatus}">${alertLabel}</span>`
          : "";

  let compactSubHtml = "";
  if (switching && !hasDetail && !hasPageError) {
    compactSubHtml = `<div class="account-sub loading-text"><span class="quota-label-text">${__mainRuntimeContext.tHtml("正在加载…")}</span></div>`;
  } else if (isLoggedOut) {
    const loginHint = active
      ? isMobile
        ? __mainRuntimeContext.t("登录已失效，点击进入重新登录")
        : __mainRuntimeContext.t("登录已失效，请在右侧重新登录")
      : acc.autoAlias
        ? __mainRuntimeContext.t("尚未登录，点击前往登录")
        : __mainRuntimeContext.t("登录已失效，点击重新登录");
    compactSubHtml = `<div class="account-sub auth-logged-out"><span class="auth-dot-inline"></span><span class="quota-label-text">${loginHint}</span></div>`;
  } else if (hasPageError) {
    compactSubHtml = `<div class="account-sub auth-page-error"><span class="auth-dot-inline error"></span><span class="quota-label-text">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(pageError!))}</span><button class="inline-relogin-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-relogin-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("清理重登")}</button></div>`;
  } else if (!hasDetail) {
    if (isCustomAcc && !acc.quotaText) {
      compactSubHtml = `<div class="account-sub"><span class="quota-label-text">${__mainRuntimeContext.tHtml("已就绪")}</span></div>`;
    } else {
      const fallbackLabel = acc.autoAlias
        ? __mainRuntimeContext.t("登录后自动同步额度")
        : __mainRuntimeContext.dashboardRefreshingAll || switching
          ? __mainRuntimeContext.t("正在同步额度明细…")
          : acc.authState === "authenticated"
            ? __mainRuntimeContext.t("已登录")
            : __mainRuntimeContext.t("已就绪");
      const quotaLabel = acc.quotaText ? __mainRuntimeContext.tBackend(acc.quotaText) : fallbackLabel;
      const isEmpty =
        acc.quotaPercent === 0 || Boolean(acc.quotaText?.includes("用尽"));
      const isLow =
        !isEmpty &&
        ((typeof acc.quotaPercent === "number" && acc.quotaPercent <= 20) ||
          Boolean(acc.quotaText?.includes("偏低")));
      const subClass = isEmpty
        ? "account-sub quota-empty"
        : isLow
          ? "account-sub quota-low"
          : "account-sub";
      const barHtml =
        typeof acc.quotaPercent === "number"
          ? `<span class="mini-quota-track"><span class="mini-quota-fill ${isEmpty ? "empty" : isLow ? "low" : ""}" style="width:${Math.max(0, Math.min(100, acc.quotaPercent))}%"></span></span>`
          : "";
      compactSubHtml = `<div class="${subClass}">${barHtml}<span class="quota-label-text">${__mainRuntimeContext.escapeHtml(quotaLabel)}</span></div>`;
    }
  }

  const rowClass = [
    "account-row",
    hasDetail ? "has-detail" : "",
    active ? "active" : "",
    switching ? "switching" : "",
    isLoggedOut ? "logged-out" : "",
    hasPageError ? "has-page-error" : "",
    alertStatus !== "normal" ? `alert-${alertStatus}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const avatarClass = [
    "avatar",
    acc.autoAlias ? "pending-identity" : acc.providerId,
  ].join(" ");

  const resolvedAvatarUrl = __mainRuntimeContext.resolveAccountAvatarUrl(acc);
  const avatarNodeHtml = resolvedAvatarUrl
    ? `<div class="avatar has-photo"><img src="${__mainRuntimeContext.escapeHtml(resolvedAvatarUrl)}" class="avatar-photo" alt="" draggable="false" /></div>`
    : `<div class="${avatarClass}">${__mainRuntimeContext.escapeHtml(avatarText)}</div>`;

  const showManualAliasHint =
    !isLoggedOut &&
    !hasPageError &&
    acc.authState === "authenticated" &&
    acc.autoAlias &&
    acc.alias === "已登录账号";

  return `
    <div class="${rowClass}" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-switch-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" ${!isMobile && canReorder ? `draggable="true"` : ""}>
      <div class="account-header">
        <div class="avatar-wrap">
          ${avatarNodeHtml}
          ${switching ? `<span class="avatar-spinner"></span>` : ""}
          ${active ? `<span class="status-dot ${isLoggedOut ? "offline" : hasPageError ? "error" : ""}"></span>` : ""}
        </div>
        <div class="account-meta">
          <div class="account-alias-row">
            <span class="account-alias" title="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(acc.alias))}</span>
            ${proxyBadgeHtml}
            ${(acc.providerId === "hark" || acc.providerId === "muse") && acc.lightweightChat ? `<span class="proxy-badge lightweight-pill" title="${__mainRuntimeContext.tHtml("已开启原生轻量单聊")}">${__mainRuntimeContext.tHtml("轻量")}</span>` : ""}
            ${shortcutHint}
            ${timezoneBadgeHtml}
            ${alertBadgeHtml}
          </div>
          ${showManualAliasHint ? `<div class="alias-manual-hint"><span>${__mainRuntimeContext.tHtml("未获取到邮箱")}</span><button class="inline-rename-link" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-rename-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" type="button">${__mainRuntimeContext.tHtml("手动改名")}</button></div>` : ""}
          ${compactSubHtml}
          ${!hasDetail && !isLoggedOut && !hasPageError && !switching && cookieInfo ? `<div class="cookie-expiry-line inline ${cookieInfo.tone}" title="${__mainRuntimeContext.escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${__mainRuntimeContext.escapeHtml(cookieInfo.shortText)}</span></div>` : ""}
        </div>
        <div class="row-ops">
          ${canReorder ? `
            <div class="reorder-stack">
              <button class="reorder-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-move-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-move-dir="up" title="${__mainRuntimeContext.tHtml("上移")}" aria-label="${__mainRuntimeContext.tHtml("上移")}" type="button" ${idx === 0 ? "disabled" : ""}>▲</button>
              <button class="reorder-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-move-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-move-dir="down" title="${__mainRuntimeContext.tHtml("下移")}" aria-label="${__mainRuntimeContext.tHtml("下移")}" type="button" ${idx === totalCount - 1 ? "disabled" : ""}>▼</button>
            </div>
          ` : ""}
      ${!isMobile ? `
            <button class="action-icon-btn ${switching ? "spinning" : ""}" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-reload-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" title="${__mainRuntimeContext.tHtml("强制刷新页面")}" type="button" ${switching ? "disabled" : ""}>${__mainRuntimeContext.ICON_REFRESH}</button>
          ` : ""}
          ${(acc.providerId === "hark" || acc.providerId === "muse") && (acc.authState === "authenticated" || acc.lightweightChat) ? `
            <button class="action-icon-btn lightweight-toggle-btn ${acc.lightweightChat ? "active" : ""}" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-lightweight-enabled="${acc.lightweightChat ? "1" : "0"}" title="${acc.lightweightChat ? __mainRuntimeContext.t("当前为原生轻量单聊，点击切回网页端") : __mainRuntimeContext.t("开启原生轻量单聊（省内存防遮挡）")}" aria-label="${__mainRuntimeContext.tHtml("切换原生轻量单聊")}" type="button">${__mainRuntimeContext.ICON_BOLT}</button>
          ` : ""}
          ${supportsCookieCopy ? `
            <button class="action-icon-btn copy-cookie-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-copy-cookie-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" data-copy-label="${__mainRuntimeContext.tHtml("复制 Cookie")}" aria-label="${__mainRuntimeContext.tHtml("复制 Cookie")}" type="button">
              <span class="copy-cookie-icon" aria-hidden="true"></span>
            </button>
          ` : ""}
          <button class="action-icon-btn" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-rename-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" title="${__mainRuntimeContext.tHtml("账号设置")}" type="button">${__mainRuntimeContext.ICON_EDIT}</button>
          <button class="action-icon-btn danger" data-provider-id="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" title="${__mainRuntimeContext.tHtml("从本机移除")}" type="button">${__mainRuntimeContext.ICON_TRASH}</button>
          ${isMobile && canReorder ? `<button class="mob-drag-handle" data-mob-drag-provider="${__mainRuntimeContext.escapeHtml(acc.providerId)}" data-mob-drag-uuid="${__mainRuntimeContext.escapeHtml(acc.uuid)}" title="${__mainRuntimeContext.tHtml("长按拖动排序")}" aria-label="${__mainRuntimeContext.tHtml("长按拖动排序")}" type="button">${__mainRuntimeContext.ICON_GRIP_SIX}</button>` : ""}
        </div>
      </div>
      ${!isLoggedOut && !hasPageError && acc.quotaDetail ? __mainRuntimeContext.renderQuotaDetailPanel(acc.quotaDetail, alertStatus, extraDepleted) : ""}
      ${hasDetail && cookieInfo ? `<div class="cookie-expiry-line ${cookieInfo.tone}" title="${__mainRuntimeContext.escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${__mainRuntimeContext.escapeHtml(cookieInfo.shortText)}</span></div>` : ""}
    </div>
  `;
}

export function renderMobileContactsTab(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot): string {
  const conflictsHtml = __mainRuntimeContext.renderConflictsHtml(state);
  const query = __mainRuntimeContext.mobileContactQuery.trim().toLowerCase();
  const forceExpand = query.length > 0;
  const enabledProviders = state.providers.filter((p) => p.enabled);

  const filteredGroups = query
    ? state.groupChats.filter((g) => g.name.toLowerCase().includes(query))
    : state.groupChats;
  const groupsCollapsed = !forceExpand && __mainRuntimeContext.mobileCollapsedGroups.has("groups");
  const groupsHtml = `
    <div class="qq-section">
      <div class="qq-section-head" data-toggle-qq-group="groups">
        <span class="qq-chevron ${groupsCollapsed ? "collapsed" : ""}">▾</span>
        <span class="qq-section-icon">${__mainRuntimeContext.ICON_GROUP}</span>
        <span class="qq-section-title">${__mainRuntimeContext.tHtml("我的群聊")}</span>
        <span class="qq-section-count">${filteredGroups.length}</span>
        <button id="create-group-btn" class="qq-head-add-btn" type="button" title="${__mainRuntimeContext.tHtml("创建群聊")}" aria-label="${__mainRuntimeContext.tHtml("创建群聊")}">${__mainRuntimeContext.ICON_PLUS}</button>
      </div>
      ${
        groupsCollapsed
          ? ""
          : `<div class="qq-section-body">
              ${
                filteredGroups.length === 0
                  ? `<div class="qq-empty-hint">${query ? __mainRuntimeContext.t("无匹配群聊") : __mainRuntimeContext.t("暂无群聊，点击右侧 + 创建")}</div>`
                  : filteredGroups
                      .map((g, gIdx) => {
                        const active = state.activeGroupId === g.id;
                        const hasNeedsAuth = __mainRuntimeContext.groupHasNeedsAuth(g);
                        const canReorderMobGroups = !query && filteredGroups.length > 1;
                        const avatarStack = g.members
                          .slice(0, 3)
                          .map((m) => {
                            const meta = __mainRuntimeContext.resolveMemberMeta(state, m);
                            return __mainRuntimeContext.renderMemberAvatarNode(
                              state,
                              meta.acc,
                              meta.alias || __mainRuntimeContext.t("成员"),
                              "group-mini-avatar",
                              meta.ext?.kind
                            );
                          })
                          .join("");
                        return `
                          <div class="group-row qq-group-item ${active ? "active" : ""}" data-select-group-id="${__mainRuntimeContext.escapeHtml(g.id)}">
                            <div class="group-avatar-stack">
                              ${avatarStack || `<div class="avatar custom group-mini-avatar">${__mainRuntimeContext.tHtml("群")}</div>`}
                            </div>
                            <div class="group-row-meta">
                              <div class="group-row-top">
                                <span class="account-alias">${__mainRuntimeContext.escapeHtml(g.name)}</span>
                                <span class="group-count-pill">${__mainRuntimeContext.tHtml("{0}人", g.members.length)}</span>
                                ${hasNeedsAuth ? `<span class="quota-warning-badge low">${__mainRuntimeContext.tHtml("待授权")}</span>` : ""}
                              </div>
                            </div>
                            <div class="row-ops">
                              ${canReorderMobGroups ? `
                                <div class="reorder-stack">
                                  <button class="reorder-btn" data-move-group-id="${__mainRuntimeContext.escapeHtml(g.id)}" data-move-dir="up" title="${__mainRuntimeContext.tHtml("上移")}" aria-label="${__mainRuntimeContext.tHtml("上移")}" type="button" ${gIdx === 0 ? "disabled" : ""}>▲</button>
                                  <button class="reorder-btn" data-move-group-id="${__mainRuntimeContext.escapeHtml(g.id)}" data-move-dir="down" title="${__mainRuntimeContext.tHtml("下移")}" aria-label="${__mainRuntimeContext.tHtml("下移")}" type="button" ${gIdx === filteredGroups.length - 1 ? "disabled" : ""}>▼</button>
                                </div>
                              ` : ""}
                              <button class="action-icon-btn" data-edit-group-id="${__mainRuntimeContext.escapeHtml(g.id)}" title="${__mainRuntimeContext.tHtml("编辑群成员与名称")}" type="button">${__mainRuntimeContext.ICON_EDIT}</button>
                              <button class="action-icon-btn danger" data-delete-group-id="${__mainRuntimeContext.escapeHtml(g.id)}" title="${__mainRuntimeContext.tHtml("删除群聊")}" type="button">${__mainRuntimeContext.ICON_TRASH}</button>
                            </div>
                          </div>
                        `;
                      })
                      .join("")
              }
            </div>`
      }
    </div>
  `;

  const providerSectionsHtml = enabledProviders
    .map((p, pIdx) => {
      const groupKey = `provider:${p.id}`;
      const allProviderAccs = state.accounts.filter((a) => a.providerId === p.id);
      const filteredAccs = query
        ? allProviderAccs.filter(
            (a) =>
              a.alias.toLowerCase().includes(query) ||
              (a.quotaText ?? "").toLowerCase().includes(query)
          )
        : allProviderAccs;
      if (query && filteredAccs.length === 0) return "";
      const collapsed = !forceExpand && __mainRuntimeContext.mobileCollapsedGroups.has(groupKey);
      const authedCount = allProviderAccs.filter((a) => a.authState === "authenticated").length;
      const countText =
        allProviderAccs.length > 0 ? `${authedCount}/${allProviderAccs.length}` : "0";
      const canReorderMobProv = !query && enabledProviders.length > 1;
      const canReorderMobAccs = !query && state.conflicts.length === 0 && filteredAccs.length > 1;
      return `
        <div class="qq-section">
          <div class="qq-section-head" data-toggle-qq-group="${__mainRuntimeContext.escapeHtml(groupKey)}">
            <span class="qq-chevron ${collapsed ? "collapsed" : ""}">▾</span>
            <span class="qq-section-logo">${__mainRuntimeContext.renderProviderLogo(p, "qq-logo-img")}</span>
            <span class="qq-section-title">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderName(p))}</span>
            <span class="qq-section-count">${countText}</span>
            ${canReorderMobProv ? `
              <div class="reorder-stack section-reorder-stack">
                <button class="reorder-btn" data-move-provider-id="${__mainRuntimeContext.escapeHtml(p.id)}" data-move-dir="up" title="${__mainRuntimeContext.tHtml("上移")}" aria-label="${__mainRuntimeContext.tHtml("上移")}" type="button" ${pIdx === 0 ? "disabled" : ""}>▲</button>
                <button class="reorder-btn" data-move-provider-id="${__mainRuntimeContext.escapeHtml(p.id)}" data-move-dir="down" title="${__mainRuntimeContext.tHtml("下移")}" aria-label="${__mainRuntimeContext.tHtml("下移")}" type="button" ${pIdx === enabledProviders.length - 1 ? "disabled" : ""}>▼</button>
              </div>
            ` : ""}
            ${p.isCustom ? `<button class="qq-head-add-btn danger" data-delete-custom-provider="${__mainRuntimeContext.escapeHtml(p.id)}" type="button" title="${__mainRuntimeContext.tHtml("删除自定义站点")}">${__mainRuntimeContext.ICON_TRASH}</button>` : ""}
            <button class="qq-head-add-btn ${__mainRuntimeContext.isUnsupportedProvider(p) ? "is-unsupported" : ""}" data-quick-add-provider="${__mainRuntimeContext.escapeHtml(p.id)}" type="button" title="${__mainRuntimeContext.isUnsupportedProvider(p) ? __mainRuntimeContext.tHtml("暂未支持") : __mainRuntimeContext.tHtml("新增 {0} 账号", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(p)))}" aria-label="${__mainRuntimeContext.tHtml("新增账号")}" ${__mainRuntimeContext.isUnsupportedProvider(p) ? `disabled aria-disabled="true"` : ""}>${__mainRuntimeContext.ICON_PLUS}</button>
          </div>
          ${
            collapsed
              ? ""
              : `<div class="qq-section-body">
                  ${
                    filteredAccs.length === 0
                      ? `<div class="qq-empty-hint">${__mainRuntimeContext.tHtml("暂无账号，点击右侧 + 新增")}</div>`
                      : filteredAccs
                          .map((acc, idx) =>
                            __mainRuntimeContext.renderAccountRowHtml(
                              __mainRuntimeContext, state,
                              acc,
                              idx,
                              filteredAccs.length,
                              true,
                              canReorderMobAccs,
                              __mainRuntimeContext.supportsAccountProxy(state.platform),
                              false
                            )
                          )
                          .join("")
                  }
                </div>`
          }
        </div>
      `;
    })
    .join("");

  const extAgents = __mainRuntimeContext.getDirectListExternalAgents(state);
  const filteredExts = query
    ? extAgents.filter(
        (e) =>
          e.name.toLowerCase().includes(query) ||
          (e.model ?? "").toLowerCase().includes(query)
      )
    : extAgents;
  const extCollapsed = !forceExpand && __mainRuntimeContext.mobileCollapsedGroups.has("external");
  const extSectionHtml =
    query && filteredExts.length === 0
      ? ""
      : `
        <div class="qq-section">
          <div class="qq-section-head" data-toggle-qq-group="external">
            <span class="qq-chevron ${extCollapsed ? "collapsed" : ""}">▾</span>
            <span class="qq-section-icon">${__mainRuntimeContext.ICON_USER_PLUS}</span>
            <span class="qq-section-title">${__mainRuntimeContext.tHtml("API / CLI 成员")}</span>
            <span class="qq-section-count">${filteredExts.length}</span>
            <button id="manage-external-agents-btn" class="qq-head-manage-btn" type="button">${__mainRuntimeContext.tHtml("管理")}</button>
          </div>
          ${
            extCollapsed
              ? ""
              : `<div class="qq-section-body">
                  ${
                    filteredExts.length === 0
                      ? `<div class="qq-empty-hint">${__mainRuntimeContext.tHtml("暂无外部成员，点击「管理」添加 OpenAI API")}</div>`
                      : filteredExts
                          .map(
                            (ext) => `
                            <div class="im-chat-row qq-ext-item" data-mobile-ext-chat-id="${__mainRuntimeContext.escapeHtml(ext.id)}">
                              <div class="avatar-wrap">${__mainRuntimeContext.renderMemberAvatarNode(state, undefined, ext.name, "", ext.kind)}</div>
                              <div class="im-chat-main">
                                <div class="im-chat-top">
                                  <span class="im-chat-name">${__mainRuntimeContext.escapeHtml(ext.name)}</span>
                                  <span class="group-count-pill">${ext.kind === "openai_api" ? "API" : "CLI"}</span>
                                  ${__mainRuntimeContext.renderExternalAgentLocationBadges(state, ext)}
                                </div>
                                <div class="im-chat-preview">${__mainRuntimeContext.escapeHtml(ext.kind === "openai_api" ? `${ext.model} · ${ext.baseUrl}` : `${ext.command} ${ext.args.join(" ")}`.trim())}</div>
                              </div>
                            </div>
                          `
                          )
                          .join("")
                  }
                </div>`
          }
        </div>
      `;

  return `
    <div class="mobile-im-header wx-mob-header">
      <div class="mobile-im-title">${__mainRuntimeContext.tHtml("联系人")}</div>
      <div class="mobile-im-header-actions">
        <button id="mobile-quick-menu-btn" class="ghost-icon-btn mobile-plus-btn" type="button" title="${__mainRuntimeContext.tHtml("快捷菜单")}" aria-label="${__mainRuntimeContext.tHtml("快捷菜单")}">${__mainRuntimeContext.ICON_PLUS}</button>
      </div>
      ${__mainRuntimeContext.renderMobileQuickMenu(state)}
    </div>
    <div class="mobile-search-bar wx-mob-search-bar">
      <span class="mobile-search-icon">${__mainRuntimeContext.ICON_SEARCH}</span>
      <input id="mobile-contact-search" class="mobile-search-input" type="search" placeholder="${__mainRuntimeContext.tHtml("搜索账号或群聊")}" value="${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.mobileContactQuery)}" />
      ${__mainRuntimeContext.mobileContactQuery ? `<button id="mobile-contact-search-clear" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("清空")}</button>` : ""}
    </div>
    ${conflictsHtml}
    <div class="mobile-im-scroll">
      <div class="qq-group-list">
        ${groupsHtml}
        ${providerSectionsHtml}
        ${extSectionHtml}
      </div>
    </div>
  `;
}

export function renderRightStage(__mainRuntimeContext: MainRuntimeContext, state: ManagerSnapshot, provider: ProviderInfo): string {
  const switchingKey = __mainRuntimeContext.effectiveSwitchingKey(state);
  const switchingAcc = switchingKey
    ? state.accounts.find(
        (a) => a.providerId === switchingKey.providerId && a.uuid === switchingKey.uuid
      )
    : undefined;

  if (switchingKey) {
    const targetName = switchingAcc
      ? __mainRuntimeContext.localizeAccountAlias(switchingAcc.alias)
      : __mainRuntimeContext.localizeProviderShortName(provider);
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-orbit">
            <span class="stage-orbit-ring"></span>
            <div class="stage-logo-tile">${__mainRuntimeContext.renderProviderLogo(provider)}</div>
          </div>
          <div class="placeholder-title">${__mainRuntimeContext.tHtml("正在加载「{0}」", __mainRuntimeContext.escapeHtml(targetName))}</div>
          <div class="placeholder-desc">${__mainRuntimeContext.tHtml("首次打开正在渲染 {0} 页面，加载完成后再次切换将瞬间直达…", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(provider)))}</div>
          <div class="progress-track"><div class="progress-bar"></div></div>
        </div>
      </main>
    `;
  }

  if (state.activeAccount?.providerId === "api" || state.activeAccount?.providerId === "cli") {
    const activeExt = __mainRuntimeContext.findDirectExternalAgentById(state, state.activeAccount?.uuid);
    if (activeExt) {
      return __mainRuntimeContext.renderExternalDirectStageCard(state, activeExt, false);
    }
  }

  if (provider.id === "cue" && state.activeAccount?.providerId === "cue") {
    const activeCue = state.accounts.find(
      (a) => a.providerId === "cue" && a.uuid === state.activeAccount?.uuid
    );
    if (activeCue) {
      if (activeCue.authState === "authenticated") {
        return __mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeCue, false);
      }
      if (state.cueBrowserWaitingUuid === activeCue.uuid) {
        return `
          <main class="right-placeholder">
            <div class="stage-card cue-stage-card" data-cue-uuid="${__mainRuntimeContext.escapeHtml(activeCue.uuid)}">
              <div class="stage-logo-orbit">
                <span class="stage-orbit-ring"></span>
                <div class="stage-logo-tile">${__mainRuntimeContext.renderProviderLogo(provider)}</div>
              </div>
              <div class="placeholder-title">${__mainRuntimeContext.tHtml("正在等待系统浏览器完成 Google 授权…")}</div>
              <div class="placeholder-desc">${__mainRuntimeContext.tHtml("请在默认浏览器中选择 Google 账号并确认返回「叠号」，授权完成后将自动接入原生协议单聊。")}</div>
              <div class="progress-track"><div class="progress-bar"></div></div>
              ${__mainRuntimeContext.cueStageError ? `<div class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.cueStageError))}</div>` : ""}
              <div class="cue-stage-actions">
                <button id="cue-cancel-waiting-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("返回登录页")}</button>
                <button id="cue-toggle-paste-btn" class="btn" type="button">${__mainRuntimeContext.tHtml("粘贴 Token")}</button>
              </div>
              ${
                __mainRuntimeContext.cueShowTokenPaste
                  ? `
                    <div class="cue-token-box">
                      <div class="cue-token-head">
                        <span>${__mainRuntimeContext.tHtml("粘贴 Cue Token / 回调 URL / Cookie")}</span>
                        <button id="cue-toggle-paste-btn-close" class="mini-link-btn" type="button">${__mainRuntimeContext.tHtml("收起")}</button>
                      </div>
                      <textarea id="cue-token-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${__mainRuntimeContext.tHtml("粘贴 cue://...token=...、cue_session_id 或 Cookie JSON")}" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.cueTokenDraft)}</textarea>
                      <div class="cue-token-actions">
                        <button id="cue-import-token-btn" class="btn mini-test-btn" type="button" ${__mainRuntimeContext.cueStageBusy ? "disabled" : ""}>${__mainRuntimeContext.cueStageBusy ? __mainRuntimeContext.t("验证中...") : __mainRuntimeContext.t("验证并写入")}</button>
                      </div>
                    </div>
                  `
                  : ""
              }
              <div class="cue-stage-danger-row"><button class="mini-link-btn danger" data-provider-id="${__mainRuntimeContext.escapeHtml(activeCue.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(activeCue.uuid)}" type="button">${__mainRuntimeContext.tHtml("移除该账号")}</button></div>
            </div>
          </main>
        `;
      }
      return `<main class="right-placeholder">${__mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeCue, false)}</main>`;
    }
  }

  if (state.selectedProviderId === "hark") {
    const activeHark = state.accounts.find(
      (a) => a.providerId === "hark" && a.uuid === state.activeAccount?.uuid
    );
    if (activeHark && state.harkBrowserWaitingUuid === activeHark.uuid) {
      return `
        <main class="right-placeholder">
          <div class="stage-card cue-stage-card" data-hark-uuid="${__mainRuntimeContext.escapeHtml(activeHark.uuid)}">
            <div class="cue-stage-spinner">
              <div class="stage-logo-tile">${__mainRuntimeContext.renderProviderLogo(provider)}</div>
            </div>
            <div class="placeholder-title">${__mainRuntimeContext.tHtml("正在等待系统浏览器完成授权…")}</div>
            <div class="placeholder-desc">${__mainRuntimeContext.tHtml("请在默认浏览器中选择登录账号，授权完成后将自动同步会话并返回「叠号」。")}</div>
            <div class="progress-track"><div class="progress-bar"></div></div>
            ${__mainRuntimeContext.harkStageError ? `<div class="update-error-box" role="alert">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(__mainRuntimeContext.harkStageError))}</div>` : ""}
            <div class="cue-stage-actions">
              <button id="hark-cancel-waiting-btn" class="btn primary" type="button" ${__mainRuntimeContext.harkStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("返回登录页")}</button>
              <button id="hark-reopen-browser-btn" class="btn" type="button" ${__mainRuntimeContext.harkStageBusy ? "disabled" : ""}>${__mainRuntimeContext.tHtml("重新打开默认浏览器")}</button>
            </div>
            <div class="cue-stage-danger-row"><button class="mini-link-btn danger" data-provider-id="${__mainRuntimeContext.escapeHtml(activeHark.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(activeHark.uuid)}" type="button">${__mainRuntimeContext.tHtml("移除该账号")}</button></div>
          </div>
        </main>
      `;
    }
  }

  if (provider.id === "xiaodou" && state.activeAccount?.providerId === "xiaodou") {
    const activeXd = state.accounts.find(
      (a) => a.providerId === "xiaodou" && a.uuid === state.activeAccount?.uuid
    );
    if (activeXd) {
      if (activeXd.authState === "authenticated") {
        return __mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeXd, false);
      }
      return `
        <main class="right-placeholder">
          ${__mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeXd, false)}
        </main>
      `;
    }
  }

  if (provider.id === "dot" && state.activeAccount?.providerId === "dot") {
    const activeDot = state.accounts.find(
      (a) => a.providerId === "dot" && a.uuid === state.activeAccount?.uuid
    );
    if (activeDot && __mainRuntimeContext.usesNativeDirectStage(activeDot)) {
      if (activeDot.authState === "authenticated") {
        return __mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeDot, false);
      }
      return `
        <main class="right-placeholder">
          ${__mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeDot, false)}
        </main>
      `;
    }
  }

  if (provider.id === "gemini" && state.activeAccount?.providerId === "gemini") {
    const activeGemini = state.accounts.find(
      (a) => a.providerId === "gemini" && a.uuid === state.activeAccount?.uuid
    );
    if (activeGemini && __mainRuntimeContext.usesNativeDirectStage(activeGemini)) {
      if (activeGemini.authState === "authenticated") {
        return __mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeGemini, false);
      }
      return `
        <main class="right-placeholder">
          ${__mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeGemini, false)}
        </main>
      `;
    }
  }

  if (
    (provider.id === "hark" || provider.id === "muse") &&
    state.activeAccount?.providerId === provider.id
  ) {
    const activeAcc = state.accounts.find(
      (a) => a.providerId === provider.id && a.uuid === state.activeAccount?.uuid
    );
    if (__mainRuntimeContext.usesNativeDirectStage(activeAcc)) {
      return __mainRuntimeContext.renderNativeDirectStageCard(state, provider, activeAcc!, false);
    }
  }

  if (!provider.enabled) {
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-tile">${__mainRuntimeContext.renderProviderLogo(provider)}</div>
          <div class="placeholder-title">${__mainRuntimeContext.tHtml("{0} · 待接入", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderName(provider)))}</div>
          <div class="placeholder-desc">${__mainRuntimeContext.tHtml("首版暂未启用应用内嵌会话。访问官网不会覆盖上次已打开的账号记录。")}</div>
          <button id="stage-open-site-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("打开 {0} 官网", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(provider)))}</button>
        </div>
      </main>
    `;
  }

  return `
    <main class="right-placeholder">
      <div class="stage-card">
        <div class="stage-logo-tile">${__mainRuntimeContext.renderProviderLogo(provider)}</div>
        <div class="placeholder-title">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderName(provider))}</div>
        <div class="placeholder-desc">${__mainRuntimeContext.tHtml("从左侧选择一个账号进入对话，或新建账号开启独立隔离登录。")}</div>
        <button id="stage-add-btn" class="btn primary" type="button">${__mainRuntimeContext.tHtml("+ 新增 {0} 账号", __mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(provider)))}</button>
      </div>
    </main>
  `;
}

export function renderDesktopStageArea(__mainRuntimeContext: MainRuntimeContext,
  state: ManagerSnapshot,
  provider: ProviderInfo,
  isGroupsView: boolean
): string {
  const extTab = __mainRuntimeContext.findDesktopExtensionTab(__mainRuntimeContext.desktopTab);
  if (extTab) {
    const extCtx = __mainRuntimeContext.buildDesktopExtensionContext(state);
    return `
      <main class="wx-stage">
        <div class="wx-stage-split">
          <div class="wx-stage-primary">
            ${extTab.renderStage(extCtx)}
          </div>
        </div>
      </main>
    `;
  }
  const drawerOpen = __mainRuntimeContext.canShowDesktopDrawer();
  const switchingKey = __mainRuntimeContext.effectiveSwitchingKey(state);
  const stageTargetKey = switchingKey ?? state.activeAccount;
  const activeAcc = !isGroupsView ? __mainRuntimeContext.findAccountRecord(state, state.activeAccount) : undefined;
  const stageTargetAcc = !isGroupsView ? __mainRuntimeContext.findAccountRecord(state, stageTargetKey) : undefined;
  const stageTargetExt = !isGroupsView ? __mainRuntimeContext.findExternalAgent(state, stageTargetKey) : undefined;
  const activeGroup = isGroupsView
    ? (state.groupChats.find((g) => g.id === state.activeGroupId) ?? state.groupChats[0])
    : undefined;
  const isWebViewStage =
    !isGroupsView &&
    Boolean(activeAcc) &&
    !__mainRuntimeContext.usesNativeDirectStage(activeAcc) &&
    !switchingKey &&
    state.conflicts.length === 0;
  const winControls = "";

  if (isWebViewStage && activeAcc) {
    const prov = state.providers.find((p) => p.id === activeAcc.providerId) ?? provider;
    const quotaState = __mainRuntimeContext.resolveQuotaState(activeAcc);
    const presence = __mainRuntimeContext.resolveAccountPresence(state, activeAcc);
    const poolSummary = __mainRuntimeContext.resolveAccountPoolSummary(state, activeAcc);
    const routeLabel = poolSummary
      ? poolSummary.pinnedNodeName
        ? __mainRuntimeContext.t("代理池: {0} · {1}", poolSummary.poolName, poolSummary.pinnedNodeName)
        : __mainRuntimeContext.t("代理池: {0}", poolSummary.poolName)
      : activeAcc.proxyUrl
        ? __mainRuntimeContext.t("独立代理")
        : "";
    const supportsLightweight =
      activeAcc.providerId === "xiaodou" ||
      ((activeAcc.providerId === "hark" || activeAcc.providerId === "muse") &&
        (activeAcc.authState === "authenticated" || Boolean(activeAcc.lightweightChat)));
    const modeHtml = supportsLightweight
      ? `
        <div class="wx-mode-seg" role="group" aria-label="${__mainRuntimeContext.tHtml("对话模式切换")}">
          <button class="wx-mode-opt" data-provider-id="${__mainRuntimeContext.escapeHtml(activeAcc.providerId)}" data-toggle-lightweight-uuid="${__mainRuntimeContext.escapeHtml(activeAcc.uuid)}" data-lightweight-enabled="0" title="${__mainRuntimeContext.tHtml("切换到轻量原生协议对话")}" type="button">${__mainRuntimeContext.tHtml("⚡ 协议")}</button>
          <span class="wx-mode-opt active">${__mainRuntimeContext.tHtml("网页")}</span>
        </div>
      `
      : `<span class="wx-stage-mode-pill webview">${__mainRuntimeContext.tHtml("网页隔离")}</span>`;
    return `
      <main class="wx-stage wx-stage-webview">
        <header class="wx-stage-header" data-wx-drag="1">
          <div class="wx-stage-title-wrap" data-wx-drag="1">
            ${__mainRuntimeContext.renderDesktopPaneToggleGroup()}
            <span class="wx-hdr-presence ${presence.state}" title="${__mainRuntimeContext.escapeHtml(presence.label)}"></span>
            <span class="wx-stage-title">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeAccountAlias(activeAcc.alias))}</span>
            <span class="wx-brand-tag">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.localizeProviderShortName(prov))}</span>
            ${modeHtml}
            ${
              presence.state === "limited"
                ? `<button class="wx-limit-switch-btn" data-smart-switch-provider="${__mainRuntimeContext.escapeHtml(activeAcc.providerId)}" type="button" title="${__mainRuntimeContext.tHtml("当前账号已达限额，点击智能切到有余量的账号")}">${__mainRuntimeContext.tHtml("已限额{0} · 智能切号", presence.resetText ? ` · ${__mainRuntimeContext.escapeHtml(presence.resetText)}` : "")}</button>`
                : activeAcc.quotaText
                  ? `<span class="wx-stage-quota-pill ${quotaState.status}">${__mainRuntimeContext.escapeHtml(__mainRuntimeContext.tBackend(activeAcc.quotaText))}</span>`
                  : ""
            }
            ${routeLabel ? `<span class="wx-stage-route-pill">${__mainRuntimeContext.escapeHtml(routeLabel)}</span>` : ""}
          </div>
          <div class="wx-stage-actions">
            ${
              presence.state === "offline"
                ? `<button class="wx-hdr-btn icon-only danger" data-provider-id="${__mainRuntimeContext.escapeHtml(activeAcc.providerId)}" data-remove-uuid="${__mainRuntimeContext.escapeHtml(activeAcc.uuid)}" type="button" title="${__mainRuntimeContext.tHtml("移除该账号")}">${__mainRuntimeContext.ICON_TRASH}</button>`
                : ""
            }
            <button class="wx-hdr-btn icon-only" data-provider-id="${__mainRuntimeContext.escapeHtml(activeAcc.providerId)}" data-reload-uuid="${__mainRuntimeContext.escapeHtml(activeAcc.uuid)}" type="button" title="${__mainRuntimeContext.tHtml("刷新网页")}">${__mainRuntimeContext.ICON_REFRESH}</button>
            <button id="desktop-drawer-toggle-btn" class="wx-hdr-btn icon-only ${drawerOpen ? "active" : ""}" type="button" title="${drawerOpen ? __mainRuntimeContext.t("收起详情面板") : __mainRuntimeContext.t("展开详情面板")}">${__mainRuntimeContext.ICON_MORE_DOTS}</button>
            ${__mainRuntimeContext.renderDesktopLeftStageSplitBtn()}
            ${winControls}
          </div>
        </header>
        <div class="wx-stage-split">
          <div class="wx-webview-mount-hole"></div>
          ${drawerOpen ? __mainRuntimeContext.renderDesktopDetailDrawer(__mainRuntimeContext, state, provider, false) : ""}
        </div>
      </main>
    `;
  }

  const hasTarget = isGroupsView ? Boolean(activeGroup) : Boolean(stageTargetAcc || stageTargetExt);
  const stageBodyHtml = isGroupsView ? __mainRuntimeContext.renderGroupRightStage(__mainRuntimeContext, state) : __mainRuntimeContext.renderRightStage(__mainRuntimeContext, state, provider);
  const splitCornerBtn = __mainRuntimeContext.renderDesktopLeftStageSplitBtn();
  const drawerCornerBtn =
    hasTarget && state.conflicts.length === 0
      ? `<button id="desktop-drawer-toggle-btn" class="wx-drawer-corner-btn ${drawerOpen ? "active" : ""}" type="button" title="${drawerOpen ? __mainRuntimeContext.t("收起详情面板") : __mainRuntimeContext.t("展开详情面板")}">${__mainRuntimeContext.ICON_MORE_DOTS}</button>`
      : "";
  const cornerActionsHtml =
    drawerCornerBtn || splitCornerBtn
      ? `<div class="wx-stage-corner-actions">${drawerCornerBtn}${splitCornerBtn}</div>`
      : "";
  return `
    <main class="wx-stage">
      <div class="wx-stage-split">
        <div class="wx-stage-primary ${drawerCornerBtn && splitCornerBtn ? "has-split-corner-btn" : ""}">
          ${stageBodyHtml}
          ${winControls}
          ${cornerActionsHtml}
        </div>
        ${drawerOpen && hasTarget && state.conflicts.length === 0 ? __mainRuntimeContext.renderDesktopDetailDrawer(__mainRuntimeContext, state, provider, isGroupsView) : ""}
      </div>
    </main>
  `;
}
