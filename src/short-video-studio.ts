import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t, tHtml } from "./i18n";
import type { AccountRecord } from "./types";

interface MuseBusInfo {
  running: boolean;
  url: string;
  token: string;
  cachedPairs: number;
}

interface ShortVideoDialogueLine {
  speaker: string;
  tone?: string;
  text: string;
  voice?: string;
  durationSecs?: number;
}

interface ShortVideoVoiceCastEntry {
  role: string;
  voice: string;
  signature?: string;
}

interface ShortVideoSceneState {
  index: number;
  narration: string;
  lines?: ShortVideoDialogueLine[];
  emotion?: string;
  emotionTransition?: string;
  imagePrompt: string;
  videoPrompt: string;
  durationSecs: number;
  actualDurationSecs?: number | null;
  ttsStatus?: string;
  keyframeAccount?: string | null;
  keyframePath?: string | null;
  keyframeStatus: string;
  videoAccount?: string | null;
  videoPath?: string | null;
  videoStatus: string;
  error?: string | null;
}

interface ShortVideoJobStatus {
  jobId: string;
  title: string;
  source?: string;
  idea: string;
  aspectRatio: string;
  characterSheet: string;
  charRefPath?: string | null;
  voiceCast?: ShortVideoVoiceCastEntry[];
  stage: string;
  running: boolean;
  stopRequested: boolean;
  outputDir: string;
  finalVideoPath?: string | null;
  lightVideoPath?: string | null;
  subtitlePath?: string | null;
  renderScriptPath?: string | null;
  plannerAccount?: string | null;
  scenes: ShortVideoSceneState[];
  logs: string[];
  error?: string | null;
  startedAtSecs: number;
  finishedAtSecs?: number | null;
}

const STAGE_LABELS: Record<string, string> = {
  scripting: "1/5 黄金三段分镜与配音表规划",
  tts: "2/5 旁白先行·多音色 TTS 合成",
  keyframes: "3/5 角色锚点图 + 垫图关键帧",
  videos: "4/5 多号并行图生视频",
  rendering: "5/5 静音对齐·卡拉OK ASS·720p压制",
  done: "已完成",
  failed: "失败",
  stopped: "已手动停止",
};

let cachedBusInfo: MuseBusInfo = { running: false, url: "", token: "", cachedPairs: 0 };
let cachedFfmpeg: {
  available: boolean;
  version: string;
  path?: string;
  edgeTtsAvailable?: boolean;
  edgeTtsPath?: string;
} = {
  available: false,
  version: "",
  path: "",
  edgeTtsAvailable: false,
  edgeTtsPath: "",
};
let cachedJobs: ShortVideoJobStatus[] = [];
let activeJobId: string | null = null;
let envLoaded = false;
let refreshInFlight = false;
let pollTimer: number | null = null;
let lastJobPollSig = "";

const draft = {
  idea: "",
  aspectRatio: "9:16",
  sceneCount: 6,
  styleHint: "",
  plannerGroup: "",
  workerGroup: "",
  narratorVoice: "zh-CN-YunjianNeural",
  bgmPath: "",
  localMediaDir: "",
  localMediaMode: "direct",
  burnSubtitles: true,
  industrialSpecV2: true,
  groupsInitialized: false,
};

export function getRunningShortVideoCount(): number {
  return cachedJobs.filter((j) => j.running).length;
}

async function refreshStudioData(forceEnv = false): Promise<boolean> {
  if (refreshInFlight && !forceEnv) return false;
  refreshInFlight = true;
  try {
    const needEnv = !envLoaded || forceEnv;
    if (needEnv) {
      envLoaded = true;
      try {
        cachedBusInfo = await invoke<MuseBusInfo>("get_muse_local_bus_info");
      } catch {
        // ignore
      }
      try {
        cachedFfmpeg = await invoke<{
          available: boolean;
          version: string;
          path?: string;
          edgeTtsAvailable?: boolean;
          edgeTtsPath?: string;
        }>("check_ffmpeg_available");
      } catch {
        // ignore
      }
    }
    try {
      cachedJobs = await invoke<ShortVideoJobStatus[]>("list_short_video_jobs");
      if (!activeJobId && cachedJobs[0]) {
        activeJobId = cachedJobs[0].jobId;
      }
    } catch {
      // ignore
    }
    const sig = cachedJobs
      .map((j) => `${j.jobId}:${j.stage}:${j.running ? 1 : 0}:${j.logs.length}`)
      .join("|");
    const changed = sig !== lastJobPollSig;
    lastJobPollSig = sig;
    return changed || needEnv;
  } finally {
    refreshInFlight = false;
  }
}

export function ensureShortVideoStudioPolling(active: boolean, onRerender: () => void): void {
  if (!active) {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    return;
  }
  if (!envLoaded) {
    void refreshStudioData().then((changed) => {
      if (changed) onRerender();
    });
  }
  if (pollTimer !== null) return;
  pollTimer = window.setInterval(() => {
    void refreshStudioData().then((changed) => {
      const hasRunning = cachedJobs.some((j) => j.running);
      if (changed && (hasRunning || cachedJobs.length > 0)) {
        onRerender();
      }
    });
  }, 2500);
}

export function renderShortVideoStudioStage(accounts: AccountRecord[]): string {
  const museGroups = Array.from(
    new Set(
      accounts
        .filter((a) => a.providerId === "muse" && a.groupName?.trim())
        .map((a) => a.groupName!.trim())
    )
  ).sort();
  const onlineMuseCount = accounts.filter(
    (a) => a.providerId === "muse" && a.authState === "authenticated"
  ).length;

  if (!draft.groupsInitialized && museGroups.length > 0) {
    draft.groupsInitialized = true;
    draft.plannerGroup = museGroups.find((g) => /策划|分镜|脚本/.test(g)) || "";
    draft.workerGroup = museGroups.find((g) => /视频产能|产能/.test(g)) || "";
  }

  const cur = cachedJobs.find((j) => j.jobId === activeJobId) || cachedJobs[0];
  const jobOptionsHtml =
    cachedJobs.length === 0
      ? `<option value="">${tHtml("暂无任务")}</option>`
      : cachedJobs
          .map(
            (j) =>
              `<option value="${escapeHtml(j.jobId)}" ${j.jobId === cur?.jobId ? "selected" : ""}>${escapeHtml(j.title)} (${escapeHtml(STAGE_LABELS[j.stage] || j.stage)})</option>`
          )
          .join("");

  let detailHtml = `<div class="star3d-task-empty">${tHtml("在左侧输入创意并点击启动，即可自动并行调度 Muse 账号池生成短视频；切换去其他账号或群聊时任务会在后台持续运行。")}</div>`;
  if (cur) {
    const scenesHtml =
      cur.scenes.length === 0
        ? `<div class="star3d-task-empty">${tHtml("正在规划分镜脚本与角色配音表...")}</div>`
        : cur.scenes
            .map(
              (s) => `
              <div class="svs-scene-row">
                <div class="svs-scene-top">
                  <strong>#${s.index} · ${escapeHtml(s.narration)}</strong>
                  <span>
                    ${s.emotion ? `<span class="star3d-pill is-todo">${escapeHtml(s.emotion)}</span>` : ""}
                    <span class="star3d-pill ${s.ttsStatus?.startsWith("done") ? "is-done" : s.ttsStatus === "running" ? "is-progress" : "is-todo"}">${tHtml("音:{0}", escapeHtml(s.ttsStatus || "queued"))}</span>
                    <span class="star3d-pill ${s.keyframeStatus === "done" ? "is-done" : s.keyframeStatus === "running" ? "is-progress" : "is-todo"}">${tHtml("图:{0}", escapeHtml(s.keyframeStatus))}${s.keyframeAccount ? `(${escapeHtml(s.keyframeAccount)})` : ""}</span>
                    <span class="star3d-pill ${s.videoStatus === "done" ? "is-done" : s.videoStatus === "running" ? "is-progress" : "is-todo"}">${tHtml("影:{0}", escapeHtml(s.videoStatus))}${s.videoAccount ? `(${escapeHtml(s.videoAccount)})` : ""}</span>
                  </span>
                </div>
                <div class="svs-scene-sub">${escapeHtml(s.imagePrompt)}</div>
                ${s.error ? `<div class="svs-scene-err">${escapeHtml(s.error)}</div>` : ""}
              </div>
            `
            )
            .join("");

    const castHtml =
      cur.voiceCast && cur.voiceCast.length > 0
        ? `<div class="svs-char-sheet"><strong>${tHtml("角色配音表：")}</strong>${cur.voiceCast
            .map((c) => `${escapeHtml(c.role)}(${escapeHtml(c.voice.replace("zh-CN-", ""))})`)
            .join(" · ")}${cur.charRefPath ? ` · <strong>${tHtml("已锁定角色基准锚点图 char_ref")}</strong>` : ""}</div>`
        : "";

    const logsHtml = cur.logs
      .slice(-10)
      .map((l) => `<div class="svs-log-line">${escapeHtml(l)}</div>`)
      .join("");

    detailHtml = `
      <div class="svs-status-bar">
        <span><strong>${escapeHtml(cur.title)}</strong>${cur.source ? ` · ${escapeHtml(cur.source)}` : ""} · ${escapeHtml(STAGE_LABELS[cur.stage] || cur.stage)}</span>
        <div class="svs-status-btns">
          ${cur.running ? `<button id="svs-stop-job-btn" class="mini-btn" type="button" data-svs-job-id="${escapeHtml(cur.jobId)}">${tHtml("停止任务")}</button>` : ""}
          <button id="svs-reveal-dir-btn" class="mini-btn" type="button" data-svs-reveal-path="${escapeHtml(cur.finalVideoPath || cur.subtitlePath || cur.outputDir)}">${tHtml("打开输出目录")}</button>
        </div>
      </div>
      ${castHtml}
      ${cur.characterSheet ? `<div class="svs-char-sheet"><strong>${tHtml("角色锁词：")}</strong>${escapeHtml(cur.characterSheet)}</div>` : ""}
      ${cur.finalVideoPath ? `<div class="svs-final-box">${tHtml("720p 成片：")}<code>${escapeHtml(cur.finalVideoPath)}</code></div>` : ""}
      ${cur.error ? `<div class="svs-scene-err">${escapeHtml(cur.error)}</div>` : ""}
      <div class="svs-scenes-list">${scenesHtml}</div>
      <div class="svs-logs-box">${logsHtml}</div>
    `;
  }

  return `
    <div class="svs-shell">
      <div class="star3d-topbar">
        <div class="star3d-brand">
          <span class="star3d-title">${tHtml("短视频自动化工坊 · muse2api 兼容网关")}</span>
          <span class="star3d-summary">
            <span class="star3d-pill is-done">${tHtml("可用 Muse 池：{0}", String(onlineMuseCount))}</span>
            <span class="star3d-pill ${cachedFfmpeg.available ? "is-progress" : "is-approval"}" title="${escapeHtml(cachedFfmpeg.path || cachedFfmpeg.version)}">${
              cachedFfmpeg.available ? tHtml("FFmpeg 就绪") : tHtml("未检测到 FFmpeg（将保留素材与合成脚本）")
            }</span>
            <span class="star3d-pill ${cachedFfmpeg.edgeTtsAvailable ? "is-done" : "is-approval"}" title="${escapeHtml(cachedFfmpeg.edgeTtsPath || "")}">${
              cachedFfmpeg.edgeTtsAvailable ? tHtml("多音色 TTS 就绪") : tHtml("未检测到 edge-tts")
            }</span>
          </span>
        </div>
        <div class="star3d-controls">
          <button id="svs-refresh-btn" class="mini-btn" type="button">${tHtml("刷新状态")}</button>
          <button id="svs-copy-moonreel-btn" class="mini-btn" type="button" ${!cachedBusInfo.running ? "disabled" : ""}>${tHtml("复制 MoonReel / muse2api 配置")}</button>
        </div>
      </div>

      <div class="svs-body">
        <section class="svs-left">
          <div class="svs-card">
            <div class="svs-card-title">${tHtml("A. 内置 muse2api / OpenAI 兼容网关（供 MoonReel 直接调用）")}</div>
            <div class="svs-gw-line">
              <span>Endpoint:</span>
              <code>${escapeHtml(cachedBusInfo.running ? `${cachedBusInfo.url}/v1` : t("加载中..."))}</code>
            </div>
            <div class="svs-gw-hint">${tHtml("已兼容 /v1/models、/v1/chat/completions、/v1/images/generations、/v1/videos，自动轮换账号池、避开视频冷却并触发失效自动重登。")}</div>
          </div>

          <div class="svs-card">
            <div class="svs-card-title">${tHtml("B. 一键短视频自动化流水线（后台运行，可自由切走聊天）")}</div>
            <div class="svs-field">
              <label for="svs-idea-input">${tHtml("短视频创意 / 主题")}</label>
              <textarea id="svs-idea-input" class="modal-input" rows="3" placeholder="${tHtml("例如：赛博朋克黑猫侠在雨夜东京追击反派，反转结局，30秒竖屏短剧")}">${escapeHtml(draft.idea)}</textarea>
            </div>
            <div class="svs-grid-2">
              <div class="svs-field">
                <label for="svs-ratio-select">${tHtml("画幅比例")}</label>
                <select id="svs-ratio-select" class="modal-input">
                  <option value="9:16" ${draft.aspectRatio !== "16:9" ? "selected" : ""}>${tHtml("9:16 竖屏（抖音/Shorts/Reels）")}</option>
                  <option value="16:9" ${draft.aspectRatio === "16:9" ? "selected" : ""}>${tHtml("16:9 横屏（YouTube/B站）")}</option>
                </select>
              </div>
              <div class="svs-field">
                <label for="svs-scenes-input">${tHtml("分镜数量 (2~8)")}</label>
                <input id="svs-scenes-input" class="modal-input" type="number" min="2" max="8" value="${draft.sceneCount}" />
              </div>
            </div>
            <div class="svs-field">
              <label for="svs-style-input">${tHtml("视觉画风与主角一致性要求（可选）")}</label>
              <input id="svs-style-input" class="modal-input" type="text" value="${escapeHtml(draft.styleHint)}" placeholder="${tHtml("例如：电影级写实、高对比霓虹光影、固定主角黑色风衣形象")}" />
            </div>
            <div class="svs-grid-2">
              <div class="svs-field">
                <label for="svs-planner-group">${tHtml("分镜策划组（可选）")}</label>
                <select id="svs-planner-group" class="modal-input">
                  <option value="">${tHtml("全池自动优选")}</option>
                  ${museGroups
                    .map(
                      (g) =>
                        `<option value="${escapeHtml(g)}" ${g === draft.plannerGroup ? "selected" : ""}>${escapeHtml(g)}</option>`
                    )
                    .join("")}
                </select>
              </div>
              <div class="svs-field">
                <label for="svs-worker-group">${tHtml("出图/视频产能组（可选）")}</label>
                <select id="svs-worker-group" class="modal-input">
                  <option value="">${tHtml("全池自动轮换")}</option>
                  ${museGroups
                    .map(
                      (g) =>
                        `<option value="${escapeHtml(g)}" ${g === draft.workerGroup ? "selected" : ""}>${escapeHtml(g)}</option>`
                    )
                    .join("")}
                </select>
              </div>
            </div>
            <div class="svs-grid-2">
              <div class="svs-field">
                <label for="svs-local-dir-input">${tHtml("本地照片目录（可选，自动均匀抽样）")}</label>
                <div class="svs-inline-flex">
                  <input id="svs-local-dir-input" class="modal-input svs-flex-1" type="text" value="${escapeHtml(draft.localMediaDir)}" placeholder="${tHtml("如 D:\\xSoft\\photos\\婚纱\\精修")}" />
                  <button id="svs-pick-local-dir-btn" class="mini-btn" type="button">${tHtml("选目录")}</button>
                </div>
              </div>
              <div class="svs-field">
                <label for="svs-local-mode-select">${tHtml("本地照片使用方式")}</label>
                <select id="svs-local-mode-select" class="modal-input">
                  <option value="direct" ${draft.localMediaMode !== "reference" ? "selected" : ""}>${tHtml("实拍直出（跳过AI生图，直接图生视频）")}</option>
                  <option value="reference" ${draft.localMediaMode === "reference" ? "selected" : ""}>${tHtml("参考垫图（首张作锚点，AI扩展分镜）")}</option>
                </select>
              </div>
            </div>
            <div class="svs-grid-2">
              <div class="svs-field">
                <label for="svs-narrator-voice">${tHtml("叙述者固定音色（角色自动分音）")}</label>
                <select id="svs-narrator-voice" class="modal-input">
                  <option value="zh-CN-YunjianNeural" ${draft.narratorVoice === "zh-CN-YunjianNeural" ? "selected" : ""}>${tHtml("云健 · 沉稳文化解说男声（推荐）")}</option>
                  <option value="zh-CN-YunxiNeural" ${draft.narratorVoice === "zh-CN-YunxiNeural" ? "selected" : ""}>${tHtml("云希 · 青年叙述男声")}</option>
                  <option value="zh-CN-YunyangNeural" ${draft.narratorVoice === "zh-CN-YunyangNeural" ? "selected" : ""}>${tHtml("云扬 · 专业播音男声")}</option>
                  <option value="zh-CN-XiaoxiaoNeural" ${draft.narratorVoice === "zh-CN-XiaoxiaoNeural" ? "selected" : ""}>${tHtml("晓晓 · 温润故事女声")}</option>
                </select>
              </div>
              <div class="svs-field">
                <label for="svs-bgm-path">${tHtml("古风 BGM 本地路径（可选，自动 -20dB 闪避）")}</label>
                <input id="svs-bgm-path" class="modal-input" type="text" value="${escapeHtml(draft.bgmPath)}" placeholder="${tHtml("如 D:\\Music\\chinese-traditional.mp3")}" />
              </div>
            </div>
            <label class="svs-check-row">
              <input id="svs-spec-v2" type="checkbox" ${draft.industrialSpecV2 ? "checked" : ""} />
              <span>${tHtml("启用 AI解华章 v2.3.12 工业规范（Q版3D卡通 + 锚点垫图 + 多音色音频驱动 + 禁口型穿帮）")}</span>
            </label>
            <label class="svs-check-row">
              <input id="svs-burn-subs" type="checkbox" ${draft.burnSubtitles ? "checked" : ""} />
              <span>${tHtml("自动生成卡拉OK ASS 字幕（距底 400px 安全区，流金扫色，≤14字/行）并烧录")}</span>
            </label>
            <div class="svs-actions">
              <button id="svs-start-btn" class="btn primary" type="button" ${onlineMuseCount === 0 ? "disabled" : ""}>${tHtml("一键启动短视频流水线")}</button>
            </div>
          </div>
        </section>

        <section class="svs-right">
          <div class="svs-card svs-monitor-card">
            <div class="svs-monitor-head">
              <span class="svs-card-title">${tHtml("流水线实时监控与产物")}</span>
              <select id="svs-job-select" class="star3d-select">${jobOptionsHtml}</select>
            </div>
            <div id="svs-job-detail" class="svs-job-detail">${detailHtml}</div>
          </div>
        </section>
      </div>
    </div>
  `;
}

export function bindShortVideoStudioEvents(
  onNotice: (msg: string) => void,
  onRerender: () => void
): void {
  document.querySelector<HTMLTextAreaElement>("#svs-idea-input")?.addEventListener("input", (ev) => {
    draft.idea = (ev.currentTarget as HTMLTextAreaElement).value;
  });
  document.querySelector<HTMLSelectElement>("#svs-ratio-select")?.addEventListener("change", (ev) => {
    draft.aspectRatio = (ev.currentTarget as HTMLSelectElement).value || "9:16";
  });
  document.querySelector<HTMLInputElement>("#svs-scenes-input")?.addEventListener("input", (ev) => {
    draft.sceneCount = Math.max(2, Math.min(8, Number((ev.currentTarget as HTMLInputElement).value) || 4));
  });
  document.querySelector<HTMLInputElement>("#svs-style-input")?.addEventListener("input", (ev) => {
    draft.styleHint = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLSelectElement>("#svs-planner-group")?.addEventListener("change", (ev) => {
    draft.plannerGroup = (ev.currentTarget as HTMLSelectElement).value;
  });
  document.querySelector<HTMLSelectElement>("#svs-worker-group")?.addEventListener("change", (ev) => {
    draft.workerGroup = (ev.currentTarget as HTMLSelectElement).value;
  });
  document.querySelector<HTMLInputElement>("#svs-local-dir-input")?.addEventListener("input", (ev) => {
    draft.localMediaDir = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector("#svs-pick-local-dir-btn")?.addEventListener("click", async () => {
    try {
      const picked = await invoke<string | null>("pick_download_directory", {
        currentDirectory: draft.localMediaDir.trim() || null,
      });
      if (picked) {
        draft.localMediaDir = picked;
        onRerender();
      }
    } catch (err) {
      onNotice(t("选择目录失败：{0}", String(err)));
    }
  });
  document.querySelector<HTMLSelectElement>("#svs-local-mode-select")?.addEventListener("change", (ev) => {
    draft.localMediaMode = (ev.currentTarget as HTMLSelectElement).value || "direct";
  });
  document.querySelector<HTMLSelectElement>("#svs-narrator-voice")?.addEventListener("change", (ev) => {
    draft.narratorVoice = (ev.currentTarget as HTMLSelectElement).value || "zh-CN-YunjianNeural";
  });
  document.querySelector<HTMLInputElement>("#svs-bgm-path")?.addEventListener("input", (ev) => {
    draft.bgmPath = (ev.currentTarget as HTMLInputElement).value;
  });
  document.querySelector<HTMLInputElement>("#svs-spec-v2")?.addEventListener("change", (ev) => {
    draft.industrialSpecV2 = Boolean((ev.currentTarget as HTMLInputElement).checked);
  });
  document.querySelector<HTMLInputElement>("#svs-burn-subs")?.addEventListener("change", (ev) => {
    draft.burnSubtitles = Boolean((ev.currentTarget as HTMLInputElement).checked);
  });

  document.querySelector("#svs-refresh-btn")?.addEventListener("click", async () => {
    await refreshStudioData(true);
    onRerender();
  });

  document.querySelector("#svs-copy-moonreel-btn")?.addEventListener("click", async () => {
    const snippet = [
      `MUSE2API_BASE_URL=${cachedBusInfo.url}/v1`,
      `OPENAI_BASE_URL=${cachedBusInfo.url}/v1`,
      `OPENAI_API_KEY=${cachedBusInfo.token}`,
      `MUSE2API_API_KEY=${cachedBusInfo.token}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(snippet);
      onNotice(t("已复制 MoonReel / muse2api 网关配置到剪贴板"));
    } catch {
      onNotice(snippet);
    }
  });

  document.querySelector<HTMLSelectElement>("#svs-job-select")?.addEventListener("change", (ev) => {
    activeJobId = (ev.currentTarget as HTMLSelectElement).value || null;
    onRerender();
  });

  document.querySelector("#svs-start-btn")?.addEventListener("click", async () => {
    const idea = draft.idea.trim();
    if (!idea) {
      onNotice(t("请先输入短视频创意或主题"));
      return;
    }
    try {
      const created = await invoke<ShortVideoJobStatus>("start_short_video_job", {
        config: {
          idea,
          aspectRatio: draft.aspectRatio,
          sceneCount: draft.sceneCount,
          styleHint: draft.styleHint.trim(),
          plannerGroup: draft.plannerGroup,
          workerGroup: draft.workerGroup,
          narratorVoice: draft.narratorVoice,
          bgmPath: draft.bgmPath.trim(),
          localMediaDir: draft.localMediaDir.trim(),
          localMediaMode: draft.localMediaMode,
          burnSubtitles: draft.burnSubtitles,
          industrialSpecV2: draft.industrialSpecV2,
        },
      });
      activeJobId = created.jobId;
      onNotice(t("已启动短视频自动化流水线：{0}（后台运行，可随时切去聊天）", created.title));
      await refreshStudioData();
      onRerender();
    } catch (err) {
      onNotice(t("启动失败：{0}", String(err)));
    }
  });

  document.querySelector<HTMLElement>("#svs-stop-job-btn")?.addEventListener("click", async (ev) => {
    const jid = (ev.currentTarget as HTMLElement).dataset.svsJobId || "";
    if (!jid) return;
    try {
      await invoke("stop_short_video_job", { jobId: jid });
      await refreshStudioData();
      onRerender();
    } catch (err) {
      onNotice(String(err));
    }
  });

  document.querySelector<HTMLElement>("#svs-reveal-dir-btn")?.addEventListener("click", async (ev) => {
    const target = (ev.currentTarget as HTMLElement).dataset.svsRevealPath || "";
    if (!target) return;
    try {
      await invoke("open_short_video_output_dir", { path: target });
    } catch (err) {
      onNotice(t("打开目录失败：{0}", String(err)));
    }
  });
}
