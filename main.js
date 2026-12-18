(function () {
    'use strict';

    const host = window.parent || window;
    try { host.ACUVisualizerUI?.destroy?.(); } catch (e) { console.warn('[ACU UI] 卸除舊實例失敗:', e); }
    if (host !== window) {
        try { window.ACUVisualizerUI?.destroy?.(); } catch (e) { console.warn('[ACU UI] 卸除舊實例失敗:', e); }
    }

    const SCRIPT_ID = 'acu_visualizer_ui_v20_pagination';
    // 版本号：儀表盤標題右側顯示，用於確認酒館是否已載入最新版
    const ACU_UI_VERSION = 'v23.39';
    const STORAGE_KEY_TABLE_ORDER = 'acu_table_order';
    const STORAGE_KEY_ACTION_ORDER = 'acu_action_order';
    const STORAGE_KEY_ACTIVE_TAB = 'acu_active_tab';
    const STORAGE_KEY_UI_CONFIG = 'acu_ui_config_v18';
    const STORAGE_KEY_LAST_SNAPSHOT = 'acu_data_snapshot_v18_5';
    const STORAGE_KEY_UI_COLLAPSE = 'acu_ui_collapse_state';
    const STORAGE_KEY_TABLE_HEIGHTS = 'acu_table_heights';
    const STORAGE_KEY_REVERSE_TABLES = 'acu_reverse_tables';
    const STORAGE_KEY_HIDDEN_TABLES = 'acu_hidden_tables';
    const STORAGE_KEY_TABLE_STYLES = 'acu_table_styles';
    const STORAGE_KEY_CELL_HISTORY = 'acu_cell_history_v1';
    const MAX_CELL_HISTORY = 10;
    const STORAGE_KEY_MANUAL_BUTTONS = 'acu_manual_buttons_v1';

    const TAB_DASHBOARD = 'acu_tab_dashboard_home';
    const STORAGE_KEY_DASH_CONFIG = 'acu_dash_config_v1';
    let isDashEditing = false;


    let isInitialized = false;
    let isSaving = false;
    let isEditingOrder = false;
    let currentDiffMap = new Set();
    let lastAnnouncedDiff = '';
    let lastPaintedDataSig = '';
    let lastPaintedSnapSig = '';
    let cellHistoryCache = null;
    let cellHistoryDirty = false;
    let observer = null;
    let chatObservedEl = null;
    let presenceTimer = null;
    let stopped = false;
    let waitTimer = null;
    let loadListener = null;
    let isCollapsed = localStorage.getItem(STORAGE_KEY_UI_COLLAPSE) === 'true';
    let globalScrollTop = 0;
    let currentPage = 1;
    let currentSearchTerm = '';
    let selectedRows = new Map();
    let cachedTableData = null;
    let isMultiSelectMode = false;
    let pendingDeletes = new Set();

    let hideOptionsUntilUpdate = false;
    let lastOptionDataCheck = '';
    let renderLock = 0;
    let anchorTimer = null;
    let anchorWantRebuild = false;
    let lastAnchorRebuildAt = 0;
    let reconcileTick = 0;
    let dbgRender = 0, dbgNav = 0, dbgCtx = 0, dbgCell = 0, dbgErr = '', dbgTables = '', dbgMode = '', dbgDash = '';
    let turnBaselineFrozen = false;
    let unfreezeTimer = null;
    let stBindTimer = null;
    let stBindTries = 0;
    let stUnsubs = [];
    let lastEmbeddedDashPayload = null;
    let lastEmbeddedOptPayload = null;

    const UpdateController = {
        _suppressNext: false,
        _resetTimer: null,
        _silentTimer: null,
        runSilently: async (action) => {
            UpdateController._suppressNext = true;
            let result = false;
            try {
                result = await action();
            } catch (e) {
                UpdateController._suppressNext = false;
                console.error(e);
                result = false;
            }
            clearTimeout(UpdateController._silentTimer);
            UpdateController._silentTimer = setTimeout(() => {
                if (stopped) return;
                UpdateController._suppressNext = false;
            }, 2000);
            return result;
        },
        handleUpdate: () => {
            if (stopped) return;
            if (UpdateController._suppressNext) {
                clearTimeout(UpdateController._resetTimer);
                UpdateController._resetTimer = setTimeout(() => {
                    UpdateController._suppressNext = false;
                }, 500);
                return;
            }
            if (isEditingOrder) return;
            const { $ } = getCore();
            const data = getCore().getDB()?.exportTableAsJson?.();
            if (data && $ && $('.acu-wrapper').length) {
                const dataSig = sigOf(data);
                const snapSig = sigOf(loadSnapshot());
                if (dataSig && dataSig === lastPaintedDataSig && snapSig === lastPaintedSnapSig) {
                    cachedTableData = data;
                    return;
                }
            }
            cachedTableData = null;
            renderInterface(true);
        }
    };

    const DEFAULT_CONFIG = {
        theme: 'aurora',
        fontFamily: 'default',
        cardWidth: 280,
        fontSize: 13,
        optionFontSize: 13,
        dashboardFontSize: 13,
        itemsPerPage: 20,
        highlightNew: false,
        highlightColor: 'orange',
        layout: 'vertical',
        limitLongText: false,
        showDashboard: true,
        customTitleColor: false,
        titleColor: 'orange',
        gridColumns: (window.innerWidth <= 768 ? 4 : 0),
        showOptionPanel: false,
        clickOptionToAutoSend: false,
        collapseStyle: 'bar',
        collapsePosition: 'center',
        frontendPosition: 'bottom',
        dashboardPosition: 'embedded',
        dashboardDefaultExpanded: false,
        dashboardHighlightChanges: true,
        dbTheme: 'default',
        dbTransparentMap: {}
    };

    const THEMES = [
        { id: 'retro', name: '复古羊皮' },
        { id: 'dark', name: '极夜深空' },
        { id: 'modern', name: '现代清爽' },
        { id: 'forest', name: '森之物语' },
        { id: 'ocean', name: '深海幽蓝' },
        { id: 'cyber', name: '赛博霓虹' },
        { id: 'sakura', name: '浅粉落樱' },
        { id: 'aurora', name: '极光幻境' },
        { id: 'sunset', name: '日落沙滩' },
        { id: 'starship', name: '星际迷航' },
        { id: 'sky', name: '天空之境' }
    ];

        const FONTS = [
        { id: 'default', name: '系统默认', val: `'Segoe UI', 'Microsoft YaHei', sans-serif` },
        { id: 'noto-sans', name: '思源黑体', val: `'Noto Sans SC', sans-serif` },
        { id: 'noto-serif', name: '思源宋体', val: `'Noto Serif SC', serif` },
        { id: 'mashanzheng', name: '古风书法', val: `'Ma Shan Zheng', cursive` },
        { id: 'zcool', name: '快乐圆体', val: `'ZCOOL KuaiLe', cursive` },
        { id: 'longcang', name: '行书手写', val: `'Long Cang', cursive` },
        { id: 'mono', name: '代码等宽', val: `'Consolas', 'Monaco', monospace` },
        { id: 'kaiti', name: '清雅楷体', val: `'KaiTi', 'STKaiti', '楷体', serif` },
    ];

    const HIGHLIGHT_COLORS = {
        orange: { main: '#d35400', bg: 'rgba(211, 84, 0, 0.1)', name: '活力橙' },
        red:    { main: '#e91e63', bg: 'rgba(233, 30, 99, 0.1)', name: '绯红' },
        blue:   { main: '#2196f3', bg: 'rgba(33, 150, 243, 0.1)', name: '海蓝' },
        green:  { main: '#27ae60', bg: 'rgba(39, 174, 96, 0.1)', name: '翠绿' },
        purple: { main: '#9b59b6', bg: 'rgba(155, 89, 182, 0.1)', name: '梦幻紫' },
        cyan:   { main: '#00bcd4', bg: 'rgba(0, 188, 212, 0.1)', name: '青空蓝' },
        teal:   { main: '#1abc9c', bg: 'rgba(26, 188, 156, 0.1)', name: '青绿' }
    };

    const THEME_VARS = {
        retro: { bgNav: '#e6e2d3', bgPanel: '#e6e2d3', border: '#bfb29e', textMain: '#5e4b35', textSub: '#888', btnBg: '#d6ccbc', btnHover: '#cbbba8', btnActiveBg: '#8d7b6f', btnActiveText: '#fdfaf5', tableHead: '#efebe4', tableHover: '#f0ebe0', shadow: 'rgba(0,0,0,0.1)', menuBg: '#fff', menuText: '#333', cardBg: '#fffef9', badgeBg: '#efebe4', inputBg: 'rgba(255,255,255,0.5)', overlayBg: 'rgba(94, 75, 53, 0.4)' },
        dark: { uiColor: '#6a5acd', bgNav: 'rgba(30, 30, 30, 0.95)', bgPanel: 'rgba(25, 25, 25, 0.95)', border: '#555', textMain: '#f5f5f5', textSub: '#bbb', btnBg: '#3a3a3a', btnHover: '#4a4a4a', btnActiveBg: '#6a5acd', btnActiveText: '#fff', tableHead: 'rgba(40, 40, 40, 0.9)', tableHover: 'rgba(58, 58, 58, 0.5)', shadow: 'rgba(0,0,0,0.6)', cardBg: 'rgba(35, 35, 35, 0.9)', badgeBg: '#3a3f4b', menuBg: '#333', menuText: '#f5f5f5', inputBg: 'rgba(0,0,0,0.3)', overlayBg: 'rgba(0,0,0,0.75)' },
        modern: { bgNav: '#ffffff', bgPanel: '#f8f9fa', border: '#dee2e6', textMain: '#333', textSub: '#6c757d', btnBg: '#e9ecef', btnHover: '#dee2e6', btnActiveBg: '#0d6efd', btnActiveText: '#fff', tableHead: '#f8f9fa', tableHover: '#e9ecef', shadow: 'rgba(0,0,0,0.08)', cardBg: '#ffffff', badgeBg: '#f1f3f5', menuBg: '#fff', menuText: '#333', inputBg: '#ffffff', overlayBg: 'rgba(0,0,0,0.3)' },
        forest: { bgNav: '#e8f5e9', bgPanel: '#e8f5e9', border: '#a5d6a7', textMain: '#333333', textSub: '#555555', uiColor: '#1b5e20', btnBg: '#c8e6c9', btnHover: '#a5d6a7', btnActiveBg: '#2e7d32', btnActiveText: '#fff', tableHead: '#dcedc8', tableHover: '#f1f8e9', shadow: 'rgba(0,0,0,0.1)', cardBg: '#ffffff', badgeBg: '#dcedc8', menuBg: '#fff', menuText: '#2e7d32', inputBg: 'rgba(255,255,255,0.7)', overlayBg: 'rgba(27, 94, 32, 0.2)' },
        ocean: { bgNav: '#f0f9ff', bgPanel: '#f0f9ff', border: '#bae6fd', textMain: '#333333', textSub: '#555555', uiColor: '#0369a1', btnBg: '#e0f2fe', btnHover: '#bae6fd', btnActiveBg: '#0ea5e9', btnActiveText: '#fff', tableHead: '#e0f2fe', tableHover: '#f0f9ff', shadow: 'rgba(3, 105, 161, 0.15)', cardBg: '#ffffff', badgeBg: '#e0f2fe', menuBg: '#fff', menuText: '#0369a1', inputBg: 'rgba(255,255,255,0.75)', overlayBg: 'rgba(3, 105, 161, 0.2)' },
        cyber: { bgNav: '#050505', bgPanel: '#0a0a0a', border: '#444', textMain: '#00ffcc', textSub: '#ff00ff', btnBg: '#1f1f1f', btnHover: '#333', btnActiveBg: '#ff00ff', btnActiveText: '#fff', tableHead: '#111', tableHover: '#1a1a1a', shadow: '0 0 10px rgba(0,255,204,0.3)', cardBg: '#050505', badgeBg: '#222', menuBg: '#111', menuText: '#00ffcc', inputBg: '#111', overlayBg: 'rgba(0,0,0,0.85)' },
        sakura: { bgNav: '#fff9fb', bgPanel: '#fff9fb', border: '#f0d4df', textMain: '#333333', textSub: '#555555', uiColor: '#a85876', btnBg: '#fff0f5', btnHover: '#f8deea', btnActiveBg: '#e090ad', btnActiveText: '#fff', tableHead: '#fff0f5', tableHover: '#fff5fa', shadow: 'rgba(168, 88, 118, 0.1)', cardBg: '#ffffff', badgeBg: '#fff0f5', menuBg: '#fff', menuText: '#a85876', inputBg: 'rgba(255,255,255,0.8)', overlayBg: 'rgba(168, 88, 118, 0.15)' },
        aurora: { uiColor: '#38bdf8', bgNav: 'linear-gradient(135deg, rgba(15, 23, 42, 0.95), rgba(30, 41, 59, 0.9))', bgPanel: 'linear-gradient(180deg, rgba(15, 23, 42, 0.95) 0%, rgba(51, 65, 85, 0.9) 100%)', border: 'rgba(56, 189, 248, 0.6)', textMain: '#ffffff', textSub: '#cccccc', btnBg: 'linear-gradient(135deg, rgba(56, 189, 248, 0.15), rgba(168, 85, 247, 0.15))', btnHover: 'linear-gradient(135deg, rgba(56, 189, 248, 0.25), rgba(168, 85, 247, 0.25))', btnActiveBg: 'linear-gradient(135deg, #38bdf8, #a855f7)', btnActiveText: '#fff', tableHead: 'linear-gradient(90deg, rgba(56, 189, 248, 0.1), rgba(168, 85, 247, 0.1))', tableHover: 'rgba(56, 189, 248, 0.08)', shadow: '0 8px 32px rgba(56, 189, 248, 0.15), 0 4px 16px rgba(168, 85, 247, 0.1)', cardBg: 'linear-gradient(145deg, rgba(30, 41, 59, 0.95), rgba(15, 23, 42, 0.98))', badgeBg: 'rgba(56, 189, 248, 0.2)', menuBg: '#1e293b', menuText: '#e2e8f0', inputBg: 'rgba(15, 23, 42, 0.5)', overlayBg: 'rgba(15, 23, 42, 0.8)' },
        sunset: { bgNav: 'linear-gradient(135deg, #fffaf0 0%, #fff9e6 50%, #fff5fa 100%)', bgPanel: 'linear-gradient(180deg, #fffcf5 0%, #fffafa 100%)', border: 'rgba(251, 146, 60, 0.85)', textMain: '#8a4a3b', textSub: '#d97757', btnBg: 'linear-gradient(135deg, rgba(251, 146, 60, 0.1), rgba(244, 114, 182, 0.1))', btnHover: 'linear-gradient(135deg, rgba(251, 146, 60, 0.2), rgba(244, 114, 182, 0.2))', btnActiveBg: 'linear-gradient(135deg, #ffab73, #f48fb1)', btnActiveText: '#fff', tableHead: 'linear-gradient(90deg, rgba(251, 191, 36, 0.1), rgba(251, 113, 133, 0.1))', tableHover: 'rgba(251, 146, 60, 0.05)', shadow: '0 8px 32px rgba(251, 146, 60, 0.15), 0 4px 16px rgba(244, 114, 182, 0.1)', cardBg: 'linear-gradient(145deg, #fffcf7, #fffafa)', badgeBg: '#fffaf5', menuBg: '#fff', menuText: '#8a4a3b', inputBg: 'rgba(255,255,255,0.7)', overlayBg: 'rgba(124, 45, 18, 0.1)' },
        starship: { uiColor: '#6366f1', bgNav: 'radial-gradient(ellipse at top, rgba(30, 27, 75, 0.98), rgba(15, 23, 42, 0.95)), linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #1e1b4b 100%)', bgPanel: 'linear-gradient(180deg, rgba(30, 27, 75, 0.98) 0%, rgba(49, 46, 129, 0.95) 100%)', border: 'rgba(199, 210, 254, 0.6)', textMain: '#ffffff', textSub: '#cccccc', btnBg: 'linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(236, 72, 153, 0.15), rgba(34, 211, 238, 0.1))', btnHover: 'linear-gradient(135deg, rgba(99, 102, 241, 0.3), rgba(236, 72, 153, 0.25), rgba(34, 211, 238, 0.2))', btnActiveBg: 'linear-gradient(135deg, #6366f1, #ec4899, #22d3ee)', btnActiveText: '#fff', tableHead: 'linear-gradient(90deg, rgba(99, 102, 241, 0.15), rgba(236, 72, 153, 0.1))', tableHover: 'rgba(99, 102, 241, 0.1)', shadow: '0 8px 40px rgba(99, 102, 241, 0.2), 0 4px 20px rgba(236, 72, 153, 0.1)', cardBg: 'linear-gradient(145deg, rgba(30, 27, 75, 0.95), rgba(49, 46, 129, 0.9))', badgeBg: 'rgba(99, 102, 241, 0.2)', menuBg: '#1e1b4b', menuText: '#e0e7ff', inputBg: 'rgba(0,0,0,0.4)', overlayBg: 'rgba(0,0,0,0.85)' },
        sky: { bgNav: 'linear-gradient(135deg, rgba(224, 242, 254, 0.95), rgba(238, 242, 255, 0.95))', bgPanel: 'linear-gradient(180deg, rgba(240, 249, 255, 0.95) 0%, rgba(230, 240, 255, 0.9) 100%)', border: 'rgba(56, 189, 248, 0.6)', textMain: '#000000', textSub: '#555555', uiColor: '#3b82f6', btnBg: 'linear-gradient(135deg, rgba(56, 189, 248, 0.15), rgba(129, 140, 248, 0.15))', btnHover: 'linear-gradient(135deg, rgba(56, 189, 248, 0.25), rgba(129, 140, 248, 0.25))', btnActiveBg: 'linear-gradient(135deg, #38bdf8, #818cf8)', btnActiveText: '#fff', tableHead: 'linear-gradient(90deg, rgba(56, 189, 248, 0.1), rgba(129, 140, 248, 0.1))', tableHover: 'rgba(56, 189, 248, 0.08)', shadow: '0 8px 32px rgba(56, 189, 248, 0.15), 0 4px 16px rgba(129, 140, 248, 0.1)', cardBg: 'linear-gradient(145deg, rgba(255, 255, 255, 0.9), rgba(240, 249, 255, 0.95))', badgeBg: 'rgba(56, 189, 248, 0.2)', menuBg: '#f0f9ff', menuText: '#0f172a', inputBg: 'rgba(255, 255, 255, 0.6)', overlayBg: 'rgba(15, 23, 42, 0.15)' }
    };



    const updateDynamicActionButton = () => {
        const { $ } = getCore();
        const $refreshBtn = $('#acu-btn-refresh, #acu-btn-refresh-emb');
        if (!$refreshBtn.length) return;
        if (pendingDeletes.size > 0) {
            $refreshBtn.html('<i class="fa-solid fa-save"></i>').addClass('acu-btn-save-mode').attr('title', '保存删除');
        } else {
            $refreshBtn.html('<i class="fa-solid fa-sync-alt"></i>').removeClass('acu-btn-save-mode').attr('title', '刷新数据');
        }
    };

    const bindScrollFade = ($els) => {
        if (!$els || !$els.length) return;
        $els.each(function() {
            const $t = $(this);
            $t.off('scroll.fade').on('scroll.fade', function() {
                $t.addClass('acu-show-scroll');
                clearTimeout($t.data('fadeT'));
                $t.data('fadeT', setTimeout(() => {
                    $t.removeClass('acu-show-scroll');
                }, 500));
            });
        });
    };

    const getCore = () => {
        const w = window.parent || window;
        return {
            $: window.jQuery || w.jQuery,
            getDB: () => w.AutoCardUpdaterAPI || window.AutoCardUpdaterAPI
        };
    };

    /* ===== TauriTavern 托管 ChatSurface（聊天 DOM 虚拟化）兼容层 =====
     * 官方约定：用 window.__TAURITAVERN__.api.chatSurface.isManagedOwnershipRequired() 判断；
     * 结果在整页生命周期内不变，只有在确实取到 API 时才冻结结果。
     * 托管模式下 #chat 的直接子节点只能由宿主管理，因此主面板必须挂到 #chat 之外。 */
    const ACU_MANAGED_HOST_ID = 'acu-managed-host';
    let managedChatSurfaceCache = null;
    const isManagedChatSurface = () => {
        if (managedChatSurfaceCache !== null) return managedChatSurfaceCache;
        let wins = [];
        try { wins = resolveAcuHostWindows() || []; } catch (e) { wins = []; }
        try { if (wins.indexOf(window) === -1) wins.push(window); } catch (e) { /* ignore */ }
        for (let i = 0; i < wins.length; i++) {
            try {
                const w = wins[i];
                const api = w && w.__TAURITAVERN__ && w.__TAURITAVERN__.api && w.__TAURITAVERN__.api.chatSurface;
                if (api && typeof api.isManagedOwnershipRequired === 'function') {
                    const v = api.isManagedOwnershipRequired() === true;
                    managedChatSurfaceCache = v;
                    return v;
                }
            } catch (e) { /* 跨域或其他异常：忽略并继续 */ }
        }
        return false;
    };

    // 取得（必要时创建）位于 #chat 之外的挂载容器，避免成为 ChatSurface 的 foreign direct child
    const getOrCreateManagedHost = ($) => {
        let $host = $('#' + ACU_MANAGED_HOST_ID);
        if ($host.length) {
            if (!$host.hasClass('acu-ball-host')) $host.addClass('acu-ball-host');
            return $host;
        }
        $host = $(`<div id="${ACU_MANAGED_HOST_ID}" class="acu-managed-host acu-ball-host"></div>`);
        $('body').append($host);
        return $host;
    };

    // 悬浮圆点模式：host 固定满屏、pointer-events:none，完全脱离聊天排版流
    // （不会改变 #chat 高度 → 聊天内容永不跳动）。真正的圆点/面板由内部 fixed 元素呈现。
    const updateManagedHostPosition = ($) => {
        const $host = $('#' + ACU_MANAGED_HOST_ID);
        if (!$host.length || !$host[0]) return;
        try {
            const el = $host[0];
            const body = (el.ownerDocument && el.ownerDocument.body) || $('body')[0];
            if (body && el.parentNode !== body) body.appendChild(el);
        } catch (e) { /* ignore */ }
    };

    // 停靠模式：面板停在輸入框上方（一般文件流，不覆蓋內容）。
    // 追加：聊天區「向上捲動」時自動隱藏面板（讓出空間看歷史），捲回接近底部時自動顯示。
    let managedScrollBound = false;
    let managedScrollHandler = null;
    let managedScrollWindow = null;
    let managedClickHandler = null;
    const managedScrollState = { hidden: false, scroller: null, lastDir: '', timer: null };
    const managedIsNearBottom = (el) => {
        if (!el || typeof el.scrollHeight !== 'number' || (el.clientHeight || 0) <= 0) return true;
        return (el.scrollHeight - el.scrollTop - el.clientHeight) <= 16;
    };
    // 找出 #chat 內真正在捲動的元素。
    // 關鍵：#chat 本身有 overflow-y:scroll，標準情況它就是捲動容器；
    // 只有當 #chat 自身「不」捲動（虛擬化把捲動放進子層）時，才往子層找溢出最多的元素。
    // 舊版無條件挑「溢出量最大」的子節點，可能挑到非捲動容器，
    // 導致貼底偵測 (scrollHeight - scrollTop - clientHeight) 量錯，
    // 在其實已經貼底時誤判為「可隱藏」，一隱藏就讓聊天內容向下跳。
    // 改為一律優先用 #chat。
    const resolveChatScroller = () => {
        const chatEl = $('#chat')[0];
        if (!chatEl) return null;
        const chatDiff = (chatEl.scrollHeight || 0) - (chatEl.clientHeight || 0);
        if (chatDiff > 4) return chatEl;
        let best = null;
        let bestDiff = 24;
        try {
            const nodes = chatEl.querySelectorAll('*');
            for (let i = 0; i < nodes.length; i++) {
                const n = nodes[i];
                const d = (n.scrollHeight || 0) - (n.clientHeight || 0);
                if (d > bestDiff) { best = n; bestDiff = d; }
            }
        } catch (e) { /* ignore */ }
        return best || chatEl;
    };
    // 交易式（transactional）顯隱：先套用目標狀態，量測「畫面上方第一條可見訊息」是否位移；
    // 能補償就把 scrollTop 補回去（讓該訊息固定在原畫面位置），
    // 若補不回來（例如貼底時瀏覽器把 scrollTop clamp 掉），就「還原」不隱藏。
    // 這樣保證：除非能讓閱讀錨點維持不動，否則絕不改變版面高度 →
    // 使用者永遠不會看到聊天內容因為面板顯隱而向下跳動。
    const setManagedAutohide = ($, hide) => {
        const $host = $('#' + ACU_MANAGED_HOST_ID);
        if (!$host.length) return false;
        hide = !!hide;
        if (hide === managedScrollState.hidden) return true;
        const scroller = (managedScrollState.scroller && managedScrollState.scroller.isConnected)
            ? managedScrollState.scroller : resolveChatScroller();
        const apply = (h) => {
            try { if (h) $host.addClass('acu-autohide'); else $host.removeClass('acu-autohide'); } catch (e) { /* ignore */ }
        };
        // 量測錨點：畫面上方第一條可見訊息，記下它的螢幕座標
        let anchor = null;
        let anchorTop = 0;
        try {
            if (scroller) {
                const sr = scroller.getBoundingClientRect();
                let list = scroller.querySelectorAll('.mes');
                if (!list || !list.length) list = scroller.children;
                for (let i = 0; i < list.length; i++) {
                    const r = list[i].getBoundingClientRect();
                    if (r.height > 0 && r.bottom > sr.top + 1 && r.top < sr.bottom - 1) { anchor = list[i]; anchorTop = r.top; break; }
                }
            }
        } catch (e) { /* ignore */ }
        const prevScrollTop = scroller ? scroller.scrollTop : 0;
        apply(hide);
        let ok = true;
        if (scroller && anchor) {
            try {
                let delta = anchor.getBoundingClientRect().top - anchorTop;
                if (Math.abs(delta) > 0.5) {
                    scroller.scrollTop += delta; // 可能被瀏覽器 clamp
                    delta = anchor.getBoundingClientRect().top - anchorTop;
                }
                if (Math.abs(delta) > 2) ok = false;
            } catch (e) { /* ignore */ }
        }
        if (!ok && hide) {
            // 這一下隱藏必然造成內容跳動：還原成顯示，維持原狀（絕不讓使用者看到跳動）
            apply(false);
            try { if (scroller) scroller.scrollTop = prevScrollTop; } catch (e) { /* ignore */ }
            managedScrollState.hidden = false;
            return false;
        }
        managedScrollState.hidden = hide;
        // 剛剛對 scrollTop 的補償不應再觸發顯隱判斷
        if (scroller) { managedScrollState.ignoreScrollUntil = Date.now() + 320; }
        return true;
    };
    const refreshManagedHostVisibility = ($) => {
        // 顯隱由捲動方向（上下）決定，見 bindManagedHostScroll；這裡只把 class 與真實狀態對齊，
        // 避免其他流程重建 DOM 後 class 遺失或殘留。
        const $host = $('#' + ACU_MANAGED_HOST_ID);
        if (!$host.length) return;
        // Option 1：不再自動隱藏面板（高度恆定，避免聊天內容跳動）。清掉可能殘留的隱藏 class。
        try { $host.removeClass('acu-autohide'); } catch (e) { /* ignore */ }
    };
    // 捲動「停止」後才決定顯隱：避免在平滑捲動（例如腳本的「回到最新樓層」按鍵）進行中
    // 改變 #chat 高度而讓捲動卡住/被 clamp。
    const evaluateManagedAutohide = ($) => {
        try {
            const el = (managedScrollState.scroller && managedScrollState.scroller.isConnected)
                ? managedScrollState.scroller : resolveChatScroller();
            if (!el) return;
            const $host = $('#' + ACU_MANAGED_HOST_ID);
            if (managedIsNearBottom(el)) {
                if (managedScrollState.hidden) setManagedAutohide($, false);
            } else if (managedScrollState.lastDir === 'up' && !managedScrollState.hidden) {
                // 離底部要超過面板高度再加安全邊距才隱藏；貼底時隱藏會把可捲範圍縮小造成跳動。
                // （真正的「跳不跳」由 setManagedAutohide 的交易式量測把關，這裡只是避免不必要的嘗試。）
                const hostH = ($host.length && $host.outerHeight) ? ($host.outerHeight() || 0) : 0;
                const extra = Math.max(24, Math.round(hostH * 0.5));
                const dist = (el.scrollHeight || 0) - el.scrollTop - (el.clientHeight || 0);
                if (dist > hostH + extra) setManagedAutohide($, true);
            }
        } catch (e) { /* ignore */ }
    };
    const bindManagedHostScroll = ($) => {
        if (managedScrollBound) return;
        // #chat 可能位於上層視窗（插件若在 iframe 內），要用擁有 #chat 的 window 監聽捲動
        let win = window;
        try {
            const chatEl = $('#chat')[0];
            if (chatEl && chatEl.ownerDocument && chatEl.ownerDocument.defaultView) win = chatEl.ownerDocument.defaultView;
        } catch (e) { /* ignore */ }
        managedScrollWindow = win;
        const isChatScroller = (el) => {
            const chatEl = $('#chat')[0];
            if (!chatEl || !el) return false;
            return el === chatEl || (chatEl.contains && chatEl.contains(el));
        };
        managedScrollHandler = (ev) => {
            try {
                const chatEl = $('#chat')[0];
                if (!chatEl) return;
                const tgt = (ev && ev.target && ev.target.nodeType === 1) ? ev.target : null;
                // 忽略面板內部、輸入框等與聊天無關的捲動（避免打字/面板內滾動誤觸，也避免高頻掃描卡頓）
                if (tgt && tgt.closest && tgt.closest('#' + ACU_MANAGED_HOST_ID)) return;
                const ownerDoc = chatEl.ownerDocument || document;
                const docLevel = !tgt || tgt.nodeType === 9 || tgt === ownerDoc || tgt === ownerDoc.body || tgt === ownerDoc.documentElement;
                if (!docLevel && !isChatScroller(tgt)) return;
                // 一律以「真正的捲動容器」為準（#chat 優先），避免方向/貼底判斷量錯元素而誤判可隱藏
                const el = resolveChatScroller();
                if (!el || typeof el.scrollHeight !== 'number' || (el.clientHeight || 0) <= 0) return;
                managedScrollState.scroller = el;
                const prev = (typeof el.__acuLastScrollTop === 'number') ? el.__acuLastScrollTop : el.scrollTop;
                const st = el.scrollTop;
                el.__acuLastScrollTop = st;
                if (st > prev + 1) managedScrollState.lastDir = 'down';
                else if (st < prev - 1) managedScrollState.lastDir = 'up';
                // 程式造成的捲動（隱藏/顯示面板時補償 scrollTop）不再觸發顯隱判斷，避免來回跳動
                if (managedScrollState.ignoreScrollUntil && Date.now() < managedScrollState.ignoreScrollUntil) return;
                // 停止捲動 140ms 後再評估顯隱
                if (managedScrollState.timer) { try { clearTimeout(managedScrollState.timer); } catch (e) { /* ignore */ } }
                managedScrollState.timer = setTimeout(() => { evaluateManagedAutohide($); }, 140);
            } catch (e) { /* ignore */ }
        };
        try { win.addEventListener('scroll', managedScrollHandler, true); } catch (e) { /* ignore */ }
        try { win.addEventListener('resize', managedScrollHandler); } catch (e) { /* ignore */ }
        managedScrollBound = true;
    };

    // Option 1：面板改為「固定細高度 + hover 上浮展開」，不再自動隱藏。
    // 細條本身可點擊切換「釘住」(acu-pinned) 讓面板保持展開；點擊面板外部則收起。
    let managedPinBound = false;
    const bindManagedHostPin = ($) => {
        const $host = $('#' + ACU_MANAGED_HOST_ID);
        if (!$host.length || !$host[0]) return;
        if (!managedPinBound) {
            managedPinBound = true;
            try {
                const hostEl = $host[0];
                const doc = hostEl.ownerDocument || document;
                doc.addEventListener('pointerdown', (ev) => {
                    const host = doc.getElementById(ACU_MANAGED_HOST_ID);
                    if (!host) return;
                    if (ev.target && host.contains(ev.target)) return;
                    try { host.classList.remove('acu-pinned'); } catch (e) { /* ignore */ }
                }, true);
            } catch (e) { /* ignore */ }
        }
        // 只有點到細條本身（事件 target 就是 host 元素，即 ::before/::after 區域）才切換釘住；
        // 點面板內部的按鈕不影響釘住狀態。
        try {
            $host.off('click.acupin').on('click.acupin', (ev) => {
                if (ev.target !== $host[0]) return;
                $host.toggleClass('acu-pinned');
            });
        } catch (e) { /* ignore */ }
    };

    /* ===== 悬浮圆点（ball mode）：可拖曳主圆点 + hover 环绕子圆点 ===== */
    const STORAGE_KEY_BALL_POS = 'acu_ui_ball_pos_v1';
    const BALL_SIZE = 44;
    let ballGlobalBound = false;
    let ballMoveHandler = null;
    let ballMoveDoc = null;
    const getBallPos = () => {
        try { const p = JSON.parse(localStorage.getItem(STORAGE_KEY_BALL_POS)); if (p && isFinite(p.xr) && isFinite(p.yr)) return p; } catch (e) { /* ignore */ }
        return { xr: 0.97, yr: 0.5 };
    };
    const saveBallPos = (xr, yr) => { try { localStorage.setItem(STORAGE_KEY_BALL_POS, JSON.stringify({ xr: xr, yr: yr })); } catch (e) { /* ignore */ } };
    const applyBallPos = (dock) => {
        if (!dock) return null;
        const doc = dock.ownerDocument || document;
        const win = doc.defaultView || window;
        const vw = win.innerWidth || doc.documentElement.clientWidth || 0;
        const vh = win.innerHeight || doc.documentElement.clientHeight || 0;
        const s = BALL_SIZE; const m = 10;
        const pos = getBallPos();
        let x = pos.xr * Math.max(1, vw - s) + s / 2;
        let y = pos.yr * Math.max(1, vh - s) + s / 2;
        x = Math.min(Math.max(x, s / 2 + m), vw - s / 2 - m);
        y = Math.min(Math.max(y, s / 2 + m), vh - s / 2 - m);
        dock.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
        dock.__acuCenter = { x: x, y: y };
        return dock.__acuCenter;
    };
    const positionBallPanel = ($) => {
        if (!$) return;
        const dock = $('.acu-ball-dock')[0];
        const panel = $('#acu-data-area')[0];
        if (!dock || !panel || !panel.classList.contains('visible')) return;
        const doc = panel.ownerDocument || document;
        const win = doc.defaultView || window;
        const c = dock.__acuCenter || applyBallPos(dock);
        const vw = win.innerWidth || doc.documentElement.clientWidth || 0;
        const vh = win.innerHeight || doc.documentElement.clientHeight || 0;
        // 內容/表格面板：與原始版本一致，置中顯示成接近全螢幕的大視窗，
        // 不再貼在主圓點旁邊當一個窄小的側窗。
        const pw = Math.min(1400, Math.round(vw * 0.96));
        const ph = Math.min(Math.round(vh * 0.92), vh - 48);
        const left = Math.round((vw - pw) / 2);
        const top = Math.round((vh - ph) / 2);
        panel.style.width = pw + 'px';
        panel.style.height = ph + 'px';
        panel.style.maxHeight = (vh - 24) + 'px';
        panel.style.left = left + 'px';
        panel.style.top = top + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    };
    const initBallDock = () => {
        const { $ } = getCore();
        if (!$) return;
        const dock = $('.acu-ball-dock')[0];
        const main = $('.acu-ball-main')[0];
        const ring = $('.acu-ball-ring')[0];
        if (!dock || !main || !ring) return;
        const doc = dock.ownerDocument || document;
        const win = doc.defaultView || window;
        let pad = dock.querySelector('.acu-ball-hoverpad');
        if (!pad) {
            pad = doc.createElement('div');
            pad.className = 'acu-ball-hoverpad';
            pad.id = 'acu-ball-hoverpad';
            dock.insertBefore(pad, dock.firstChild);
        }
        const subs = Array.prototype.slice.call(ring.querySelectorAll('.acu-subdot'));
        const n = subs.length;
        const groupEl = ring.querySelector('.acu-subgroup');
        const subring = $('#acu-ball-subring')[0];
        const pills = subring ? Array.prototype.slice.call(subring.querySelectorAll('.acu-subpill')) : [];
        const DOT_R = 18;
        // 透明「hover 承接層」：覆蓋主圓點 + 所有子藥丸（含兩者間空隙）的聯集矩形，
        // 讓指針從主點移到子點時始終停留在同一個可 hover 元素上，不會中途觸發收起。
        const updatePad = function () {
            if (!pad) return;
            const base = dock.__padL1;
            if (!base) return;
            let x1 = base.x1, y1 = base.y1, x2 = base.x2, y2 = base.y2;
            if (dock.classList.contains('sub-open') && dock.__padSub) {
                x1 = Math.min(x1, dock.__padSub.x1); y1 = Math.min(y1, dock.__padSub.y1);
                x2 = Math.max(x2, dock.__padSub.x2); y2 = Math.max(y2, dock.__padSub.y2);
            }
            const c = dock.__acuCenter || { x: 0, y: 0 };
            pad.style.left = Math.round(x1 - c.x) + 'px';
            pad.style.top = Math.round(y1 - c.y) + 'px';
            pad.style.width = Math.max(0, Math.round(x2 - x1)) + 'px';
            pad.style.height = Math.max(0, Math.round(y2 - y1)) + 'px';
        };
        const layoutRing = function () {
            const vw = win.innerWidth || doc.documentElement.clientWidth || 0;
            const vh = win.innerHeight || doc.documentElement.clientHeight || 0;
            const c = dock.__acuCenter || applyBallPos(dock) || { x: vw - 30, y: vh / 2 };
            const rightSide = c.x >= vw / 2;          // 主點在右半邊 → 藥丸排在左側
            const gap = 42;                            // 主點圓心到藥丸內側的距離
            const rowH = 32, rowGap = 8;
            const widths = subs.map(function (el) {
                el.style.display = 'flex';
                return Math.max(64, Math.min(190, el.offsetWidth || 120));
            });
            const totalH = n * rowH + Math.max(0, n - 1) * rowGap;
            const minTop = rowH / 2 + 6;
            const maxTop = vh - rowH / 2 - 6 - Math.max(0, n - 1) * (rowH + rowGap);
            let topVp = c.y - totalH / 2 + rowH / 2;
            const loT = Math.min(minTop, maxTop), hiT = Math.max(minTop, maxTop);
            topVp = Math.min(Math.max(topVp, loT), hiT);
            let minX = c.x - 30, maxX = c.x + 30, minY = c.y - 30, maxY = c.y + 30;
            subs.forEach(function (el, i) {
                const w = widths[i];
                let leftVp = rightSide ? (c.x - gap - w) : (c.x + gap);
                leftVp = Math.min(Math.max(leftVp, 6), vw - w - 6);
                const cy = topVp + i * (rowH + rowGap);
                el.style.left = Math.round(leftVp - c.x) + 'px';
                el.style.top = Math.round(cy - c.y) + 'px';
                el.style.setProperty('--i', String(i));
                minX = Math.min(minX, leftVp); maxX = Math.max(maxX, leftVp + w);
                minY = Math.min(minY, cy - rowH / 2); maxY = Math.max(maxY, cy + rowH / 2);
            });
            dock.__l1Left = minX; dock.__l1Right = maxX;
            dock.__ringRadius = 112;
            const m = 12;
            dock.__l1Zone = { x1: minX - m, x2: maxX + m, y1: minY - m, y2: maxY + m };
            dock.__padL1 = { x1: minX - 10, y1: minY - 10, x2: maxX + 10, y2: maxY + 10 };
            updatePad();
        };
        applyBallPos(dock);
        dock.__relayout = layoutRing;
        layoutRing();
        dock.__pinned = false;
        let closeTimer = 0;
        let subCloseTimer = 0;
        // 第二層：表格群組子圓點 → 展開帶表格名稱的藥丸清單
        const layoutSubring = function () {
            if (!subring) return;
            if (!dock.classList.contains('sub-open')) { dock.__subZone = null; return; }
            const vw = win.innerWidth || doc.documentElement.clientWidth || 0;
            const vh = win.innerHeight || doc.documentElement.clientHeight || 0;
            const c = dock.__acuCenter || applyBallPos(dock) || { x: vw - 30, y: vh / 2 };
            const bw = Math.min(190, vw - 24);
            subring.style.width = bw + 'px';
            const maxH = Math.min(Math.round(vh * 0.62), vh - 24);
            subring.style.maxHeight = maxH + 'px';
            const bh = Math.min(subring.scrollHeight || 0, maxH);
            let gx, gy, gLeft, gRight;
            if (groupEl) { const gr = groupEl.getBoundingClientRect(); gLeft = gr.left; gRight = gr.right; gy = gr.top + gr.height / 2; gx = (gr.left + gr.right) / 2; }
            else { gx = c.x; gy = c.y; gLeft = c.x; gRight = c.x; }
            const rightSide = c.x >= vw / 2;
            const off = 14;
            const l1Left = (typeof dock.__l1Left === 'number') ? dock.__l1Left : gLeft;
            const l1Right = (typeof dock.__l1Right === 'number') ? dock.__l1Right : gRight;
            let leftVp = rightSide ? (l1Left - off - bw) : (l1Right + off);
            leftVp = Math.min(Math.max(leftVp, 8), vw - bw - 8);
            let topVp = gy - bh / 2;
            topVp = Math.min(Math.max(topVp, 8), vh - bh - 8);
            subring.style.left = Math.round(leftVp - c.x) + 'px';
            subring.style.top = Math.round(topVp - c.y) + 'px';
            subring.style.transformOrigin = rightSide ? 'right center' : 'left center';
            const m = 18;
            dock.__subZone = {
                x1: Math.min(gLeft, leftVp) - m, x2: Math.max(gRight, leftVp + bw) + m,
                y1: Math.min(gy, topVp) - m, y2: Math.max(gy, topVp + bh) + m
            };
            dock.__padSub = {
                x1: Math.min(leftVp, gLeft) - 10, y1: Math.min(topVp, gy - 16) - 10,
                x2: Math.max(leftVp + bw, gRight) + 10, y2: Math.max(topVp + bh, gy + 16) + 10
            };
            updatePad();
        };
        dock.__layoutSub = layoutSubring;
        const openRing = () => { clearTimeout(closeTimer); dock.classList.add('is-open'); dock.classList.remove('is-resting'); };
        const closeSub = () => { clearTimeout(subCloseTimer); dock.classList.remove('sub-open'); dock.__subZone = null; dock.__padSub = null; updatePad(); };
        const openSub = () => {
            if (!subring || !pills.length) return;
            clearTimeout(closeTimer); clearTimeout(subCloseTimer);
            dock.classList.add('is-open', 'sub-open'); dock.classList.remove('is-resting');
            layoutSubring();
        };
        // 指標是否仍停留在「主點圓盤 / 第一層藥丸區 / 展開中的表格清單」內（含容差）。
        // 收起計時器到點前再確認一次，避免指標只是抖動、或短暫滑過主點與子點的空隙就被誤判離開而收起。
        const pointInKeep = function (p) {
            if (!p) return false;
            const c = dock.__acuCenter;
            if (c) { const dx = p.x - c.x, dy = p.y - c.y; const rr = DOT_R + 34; if (dx * dx + dy * dy <= rr * rr) return true; }
            const z = dock.__l1Zone;
            if (z && p.x >= z.x1 - 10 && p.x <= z.x2 + 10 && p.y >= z.y1 - 10 && p.y <= z.y2 + 10) return true;
            const s = dock.__subZone;
            if (dock.classList.contains('sub-open') && s && p.x >= s.x1 - 10 && p.x <= s.x2 + 10 && p.y >= s.y1 - 10 && p.y <= s.y2 + 10) return true;
            return false;
        };
        const pointInSubKeep = function (p) {
            if (!p) return false;
            const s = dock.__subZone;
            if (!s) return false;
            return (p.x >= s.x1 - 8 && p.x <= s.x2 + 8 && p.y >= s.y1 - 8 && p.y <= s.y2 + 8);
        };
        const scheduleSubClose = () => {
            clearTimeout(subCloseTimer);
            subCloseTimer = setTimeout(function () {
                // 以瀏覽器原生 :hover 為準：只要指標此刻仍在清單或其子項上，就不收。
                let stay = false;
                try { stay = !!(subring && subring.matches(':hover')); } catch (e) { stay = false; }
                if (!stay && dock.classList.contains('sub-open') && dock.__lastPointer && (Date.now() - (dock.__lastPointerAt || 0) < 800) && pointInSubKeep(dock.__lastPointer)) stay = true;
                if (stay) { scheduleSubClose(); return; }
                closeSub();
            }, 320);
        };
        const closeLater = () => {
            clearTimeout(closeTimer);
            if (dock.__pinned) return;
            closeTimer = setTimeout(function () {
                // 關鍵：收起前以原生 :hover 狀態再確認。dock 是主圓點/子圓點/承接層的祖先，
                // 只要指標此刻還停在任一後代元素上，dock.matches(':hover') 就為 true，
                // 即使中間漏掉了 pointermove/pointerenter 事件，也絕不會誤收。
                let stay = false;
                try { stay = dock.matches(':hover'); } catch (e) { stay = false; }
                if (!stay && dock.__lastPointer && (Date.now() - (dock.__lastPointerAt || 0) < 800) && pointInKeep(dock.__lastPointer)) stay = true;
                if (stay) { closeLater(); return; }
                dock.classList.remove('is-open'); closeSub();
            }, 450);
        };
        // hover 安全區：指針只要還在「主點 + 子點之間」的圓形範圍內，就保持展開，
        // 避免從主點移到子點、橫越中間空隙時子點先縮回。
        const onDocMove = function (ev) {
            dock.__lastPointer = { x: ev.clientX, y: ev.clientY };
            dock.__lastPointerAt = Date.now();
            if (!dock.classList.contains('is-open') || dock.__pinned) return;
            const c = dock.__acuCenter; if (!c) return;
            const z1 = dock.__l1Zone;
            const inL1 = z1
                ? (ev.clientX >= z1.x1 && ev.clientX <= z1.x2 && ev.clientY >= z1.y1 && ev.clientY <= z1.y2)
                : (function () { const dr = DOT_R + 30; const ddx = ev.clientX - c.x, ddy = ev.clientY - c.y; return ddx * ddx + ddy * ddy <= dr * dr; })();
            let inSub = false;
            const z = dock.__subZone;
            if (dock.classList.contains('sub-open') && z) {
                inSub = ev.clientX >= z.x1 && ev.clientX <= z.x2 && ev.clientY >= z.y1 && ev.clientY <= z.y2;
            }
            if (inL1 || inSub) { clearTimeout(closeTimer); } else { closeLater(); }
            if (dock.classList.contains('sub-open')) {
                if (inSub) { clearTimeout(subCloseTimer); } else { scheduleSubClose(); }
            }
        };
        if (ballMoveHandler && ballMoveDoc) { try { ballMoveDoc.removeEventListener('pointermove', ballMoveHandler, true); } catch (e) { /* ignore */ } }
        ballMoveHandler = onDocMove; ballMoveDoc = doc;
        try { doc.addEventListener('pointermove', onDocMove, true); } catch (e) { /* ignore */ }
        main.addEventListener('pointerenter', openRing);
        main.addEventListener('pointerleave', closeLater);
        subs.forEach(function (el) { el.addEventListener('pointerenter', openRing); el.addEventListener('pointerleave', closeLater); });
        if (pad) {
            // 指針停留在透明承接層上（含主點與子點間的空隙）時保持展開，離開才收起
            pad.addEventListener('pointerenter', function () { clearTimeout(closeTimer); if (dock.classList.contains('sub-open')) clearTimeout(subCloseTimer); });
            pad.addEventListener('pointerleave', function () { closeLater(); if (dock.classList.contains('sub-open')) scheduleSubClose(); });
        }
        if (groupEl) {
            groupEl.addEventListener('pointerenter', openSub);
            groupEl.addEventListener('pointerleave', scheduleSubClose);
            groupEl.addEventListener('click', function (ev) {
                ev.preventDefault();
                if (dock.classList.contains('sub-open')) { closeSub(); } else { openSub(); }
            });
        }
        if (subring) {
            subring.addEventListener('pointerenter', function () { clearTimeout(subCloseTimer); clearTimeout(closeTimer); });
            subring.addEventListener('pointerleave', scheduleSubClose);
        }
        pills.forEach(function (p) {
            p.addEventListener('pointerenter', function () { clearTimeout(subCloseTimer); clearTimeout(closeTimer); });
            p.addEventListener('pointerleave', scheduleSubClose);
            p.addEventListener('click', function () { setTimeout(closeSub, 0); });
        });
        let drag = null;
        const onMove = function (ev) {
            if (!drag || ev.pointerId !== drag.id) return;
            const dx = ev.clientX - drag.sx; const dy = ev.clientY - drag.sy;
            if (!drag.moved && Math.sqrt(dx * dx + dy * dy) < 5) return;
            drag.moved = true; main.classList.add('is-dragging'); dock.classList.remove('is-open', 'sub-open'); dock.__subZone = null;
            const vw = win.innerWidth || 0; const vh = win.innerHeight || 0; const s = BALL_SIZE; const m = 10;
            let cx = Math.min(Math.max(drag.cx + dx, s / 2 + m), vw - s / 2 - m);
            let cy = Math.min(Math.max(drag.cy + dy, s / 2 + m), vh - s / 2 - m);
            dock.style.transform = 'translate3d(' + Math.round(cx) + 'px,' + Math.round(cy) + 'px,0)';
            dock.__acuCenter = { x: cx, y: cy };
            if ($('#acu-data-area').hasClass('visible')) positionBallPanel($);
        };
        const onUp = function (ev) {
            if (!drag || ev.pointerId !== drag.id) return;
            const moved = drag.moved; drag = null; main.classList.remove('is-dragging');
            try { main.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
            main.removeEventListener('pointermove', onMove);
            main.removeEventListener('pointerup', onUp);
            main.removeEventListener('pointercancel', onUp);
            if (!moved) {
                dock.__pinned = !dock.__pinned;
                if (dock.__pinned) { clearTimeout(closeTimer); dock.classList.add('is-open'); }
                else { dock.classList.remove('is-open', 'sub-open'); dock.__subZone = null; }
                return;
            }
            const vw = win.innerWidth || 0; const vh = win.innerHeight || 0; const s = BALL_SIZE;
            const c = dock.__acuCenter || applyBallPos(dock);
            saveBallPos((c.x - s / 2) / Math.max(1, vw - s), (c.y - s / 2) / Math.max(1, vh - s));
            if ($('#acu-data-area').hasClass('visible')) positionBallPanel($);
        };
        main.addEventListener('pointerdown', function (ev) {
            if (ev.pointerType === 'mouse' && ev.button !== 0) return;
            const c = dock.__acuCenter || applyBallPos(dock);
            drag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, cx: c.x, cy: c.y, moved: false };
            try { main.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
            main.addEventListener('pointermove', onMove);
            main.addEventListener('pointerup', onUp);
            main.addEventListener('pointercancel', onUp);
        });
        main.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        const panelEl = $('#acu-data-area')[0];
        if (panelEl && win.MutationObserver) {
            try {
                const mo = new win.MutationObserver(function () { if (panelEl.classList.contains('visible')) positionBallPanel($); });
                mo.observe(panelEl, { attributes: true, attributeFilter: ['class'] });
                dock.__acuPanelMo = mo;
            } catch (e) { /* ignore */ }
        }
        if (panelEl && panelEl.classList.contains('visible')) positionBallPanel($);
        if (!ballGlobalBound) {
            ballGlobalBound = true;
            doc.addEventListener('pointerdown', function (ev) {
                const d = $('#acu-ball-dock')[0];
                if (!d) return;
                if (d.contains(ev.target)) return;
                if (ev.target && ev.target.closest && ev.target.closest('.acu-wrapper')) return;
                d.__pinned = false; d.classList.remove('is-open', 'sub-open'); d.__subZone = null;
            }, true);
            win.addEventListener('resize', function () {
                const d = $('#acu-ball-dock')[0];
                if (d) { applyBallPos(d); if (typeof d.__relayout === 'function') d.__relayout(); if (typeof d.__layoutSub === 'function') d.__layoutSub(); const c = getCore(); if (c && c.$ && c.$('#acu-data-area').hasClass('visible')) positionBallPanel(c.$); }
            });
        }
    };

    const getIconForTableName = (name) => {
        if (!name) return 'fa-table';
        const n = name.toLowerCase();
        if (n.includes('主角') || n.includes('角色')) return 'fa-user-circle';
        if (n.includes('通用') || n.includes('全局') || n.includes('世界') || n.includes('设定')) return 'fa-globe-asia';
        if (n.includes('背包') || n.includes('物品') || n.includes('资源') || n.includes('物资')) return 'fa-briefcase';
        if (n.includes('技能') || n.includes('武魂') || n.includes('功法') || n.includes('能力') || n.includes('神通') || n.includes('法术')) return 'fa-dragon';
        if (n.includes('势力') || n.includes('阵营') || n.includes('门派') || n.includes('组织')) return 'fa-flag';
        if (n.includes('关系') || n.includes('周边') || n.includes('npc') || n.includes('人物')) return 'fa-address-book';
        if (n.includes('任务') || n.includes('日志')) return 'fa-scroll';
        if (n.includes('地点') || n.includes('位置')) return 'fa-map-marker-alt';
        if (n.includes('总结') || n.includes('大纲')) return 'fa-book-reader';
        if (n.includes('装备') || n.includes('武器')) return 'fa-shield-alt';
        if (n.includes('事件') || n.includes('备忘') || n.includes('记录') || n.includes('日程') || n.includes('纪要')) return 'fa-clipboard-list';
        return 'fa-table';
    };

    const getBadgeStyle = (text) => { return ''; };

    const getActiveTabState = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_ACTIVE_TAB)); } catch (e) { return null; } };
    const saveActiveTabState = (tableName) => { try { localStorage.setItem(STORAGE_KEY_ACTIVE_TAB, JSON.stringify(tableName)); } catch (e) { console.error(e); } };
    const getSavedTableOrder = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_TABLE_ORDER)); } catch (e) { return null; } };
    const saveTableOrder = (tableNames) => { try { localStorage.setItem(STORAGE_KEY_TABLE_ORDER, JSON.stringify(tableNames)); } catch (e) { console.error(e); } };
    const getSavedActionOrder = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_ACTION_ORDER)); } catch (e) { return null; } };
    const saveActionOrder = (list) => { try { localStorage.setItem(STORAGE_KEY_ACTION_ORDER, JSON.stringify(list)); } catch (e) { console.error(e); } };
    const getConfig = () => { try { const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_UI_CONFIG)); return { ...DEFAULT_CONFIG, ...saved }; } catch (e) { return DEFAULT_CONFIG; } };
    const saveConfig = (newConfig) => { const current = getConfig(); const merged = { ...current, ...newConfig }; try { localStorage.setItem(STORAGE_KEY_UI_CONFIG, JSON.stringify(merged)); } catch (e) { console.error(e); } applyConfigStyles(merged); };

    const getTableHeights = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_TABLE_HEIGHTS)) || {}; } catch (e) { return {}; } };
    const saveTableHeights = (heights) => { try { localStorage.setItem(STORAGE_KEY_TABLE_HEIGHTS, JSON.stringify(heights)); } catch (e) { console.error(e); } };

    const getTableStyles = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_TABLE_STYLES)) || {}; } catch (e) { return {}; } };
    const saveTableStyles = (styles) => { try { localStorage.setItem(STORAGE_KEY_TABLE_STYLES, JSON.stringify(styles)); } catch (e) { console.error(e); } };
    const getDashConfig = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_DASH_CONFIG)) || {}; } catch (e) { return {}; } };
    const saveDashConfig = (cfg) => { try { localStorage.setItem(STORAGE_KEY_DASH_CONFIG, JSON.stringify(cfg)); } catch (e) { console.error(e); } };


    const getReverseOrderTables = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_REVERSE_TABLES)) || []; } catch (e) { return []; } };
    const saveReverseOrderTables = (list) => { try { localStorage.setItem(STORAGE_KEY_REVERSE_TABLES, JSON.stringify(list)); } catch (e) { console.error(e); } };

    const getHiddenTables = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY_HIDDEN_TABLES)) || []; } catch (e) { return []; } };
    const saveHiddenTables = (list) => { try { localStorage.setItem(STORAGE_KEY_HIDDEN_TABLES, JSON.stringify(list)); } catch (e) { console.error(e); } };

    const snapshotHasSheets = (data) => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
        return Object.keys(data).some(key => data[key] && data[key].name);
    };
    const loadSnapshot = () => {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_LAST_SNAPSHOT);
            if (!raw) return null;
            const data = JSON.parse(raw);
            if (snapshotHasSheets(data)) return data;
            localStorage.removeItem(STORAGE_KEY_LAST_SNAPSHOT);
            return null;
        } catch (e) { return null; }
    };
    const saveSnapshot = (data) => {
        if (!snapshotHasSheets(data)) return;
        try { localStorage.setItem(STORAGE_KEY_LAST_SNAPSHOT, JSON.stringify(data)); } catch (e) { console.error(e); }
    };

    const sigOf = (data) => {
        let raw = '';
        try { raw = JSON.stringify(data); } catch (e) { return ''; }
        if (!raw) return '';
        let hash = 5381;
        for (let i = 0; i < raw.length; i++) hash = ((hash << 5) + hash) ^ raw.charCodeAt(i);
        return raw.length + ':' + (hash >>> 0).toString(16);
    };

    let acuDbgEl = null;
    const acuDbgHud = () => {
        try {
            // 除錯框預設隱藏；需要時在 console 執行 localStorage.setItem('acu_debug','1') 後重載即可顯示
            if (localStorage.getItem('acu_debug') !== '1') { try { if (acuDbgEl && acuDbgEl.isConnected) acuDbgEl.remove(); } catch (e) {} return; }
            const { $ } = getCore();
            let doc = document;
            try { const w = $ && $('.acu-wrapper')[0]; if (w && w.ownerDocument) doc = w.ownerDocument; } catch (e) {}
            if (!acuDbgEl || !acuDbgEl.isConnected || acuDbgEl.ownerDocument !== doc) {
                acuDbgEl = doc.getElementById('acu-debug-hud');
                if (!acuDbgEl) {
                    acuDbgEl = doc.createElement('div');
                    acuDbgEl.id = 'acu-debug-hud';
                    acuDbgEl.style.cssText = 'position:fixed;left:6px;top:6px;z-index:2147483600;background:rgba(0,0,0,.72);color:#7f7;font:11px/1.35 monospace;padding:4px 6px;border-radius:6px;max-width:360px;pointer-events:none;white-space:pre-wrap;';
                    (doc.body || doc.documentElement).appendChild(acuDbgEl);
                }
            }
            acuDbgEl.textContent = 'ACU ' + ACU_UI_VERSION + ' [' + (dbgMode || '?') + '/' + (dbgDash || '?') + ']\nrender#' + dbgRender + ' tables:' + (dbgTables || '0') + '\nnav:' + dbgNav + ' ctx:' + dbgCtx + ' cell:' + dbgCell + '\nerr:' + (dbgErr || '-');
        } catch (e) {}
    };
    try {
        window.addEventListener('error', function (ev) { dbgErr = String((ev && (ev.message || (ev.error && ev.error.message) || ev.error)) || '').slice(0, 200); acuDbgHud(); });
        window.addEventListener('unhandledrejection', function (ev) { dbgErr = ('promise:' + String((ev && ev.reason && (ev.reason.message || ev.reason)) || '')).slice(0, 200); acuDbgHud(); });
    } catch (e) {}

    const escapeHtml = (text) => String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    // 「纪要表」中名为「纪要」的子类格子显示中文字数
    const CHAR_COUNT_TABLE = '纪要表';
    const CHAR_COUNT_FIELD = '纪要';
    const shouldShowCharCount = (tableName, headerName) => {
        if (!tableName || !headerName) return false;
        return String(tableName).trim() === CHAR_COUNT_TABLE && String(headerName).trim() === CHAR_COUNT_FIELD;
    };
    const countHanChars = (text) => {
        const s = String(text == null ? '' : text);
        try {
            const m = s.match(/\p{Script=Han}/gu);
            return m ? m.length : 0;
        } catch (e) {
            const m = s.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g);
            return m ? m.length : 0;
        }
    };
    // 字数分级：<600 红 / 600-799 黄 / 800-999 绿 / 1000-1199 黄 / >=1200 红
    const CHAR_COUNT_THRESHOLDS = { low: 600, good: 800, warn: 1000, over: 1200 };
    const getCharCountLevel = (n) => {
        const t = CHAR_COUNT_THRESHOLDS;
        if (n >= t.over) return { key: 'over', label: '过长' };
        if (n >= t.warn) return { key: 'warn', label: '偏长' };
        if (n >= t.good) return { key: 'high', label: '充足' };
        if (n >= t.low) return { key: 'mid', label: '偏少' };
        return { key: 'low', label: '不足' };
    };
    const charCountBadgeHtml = (text) => {
        const n = countHanChars(text);
        const level = getCharCountLevel(n);
        return `<span class="acu-cell-char-count acu-char-count-${level.key}" title="${level.label}：${n} 中文字">${n}字</span>`;
    };

    const getChatIsolationKey = () => {
        try {
            const w = window.parent || window;
            let ctx = null;
            try {
                ctx = w.SillyTavern?.getContext?.() || (typeof w.getContext === 'function' ? w.getContext() : null);
            } catch (e) { ctx = null; }
            let id = '';
            if (ctx) id = ctx.chatId || ctx.getCurrentChatId?.() || '';
            if (!id && w.SillyTavern) {
                const st = w.SillyTavern;
                id = (typeof st.getCurrentChatId === 'function' ? st.getCurrentChatId() : st.chatId) || '';
            }
            return id ? `chat_${id}` : '';
        } catch (e) { return ''; }
    };

    const loadCellHistory = () => {
        if (cellHistoryCache) return cellHistoryCache;
        try {
            const raw = localStorage.getItem(STORAGE_KEY_CELL_HISTORY);
            cellHistoryCache = raw ? JSON.parse(raw) : {};
        } catch (e) {
            cellHistoryCache = {};
        }
        if (!cellHistoryCache || typeof cellHistoryCache !== 'object' || Array.isArray(cellHistoryCache)) cellHistoryCache = {};
        return cellHistoryCache;
    };

    const commitCellHistory = () => {
        if (!cellHistoryDirty || !cellHistoryCache) return;
        cellHistoryDirty = false;
        try { localStorage.setItem(STORAGE_KEY_CELL_HISTORY, JSON.stringify(cellHistoryCache)); }
        catch (e) { console.error('[ACU UI] 保存格子历史失败:', e); }
    };

    const rememberCellValue = (tableName, rowIdx, colIdx, oldValue, promote) => {
        if (!tableName && tableName !== 0) return;
        const text = oldValue === undefined || oldValue === null ? '' : String(oldValue);
        const key = `${tableName}-${rowIdx}-${colIdx}`;
        const iso = getChatIsolationKey();
        const all = loadCellHistory();
        const list = Array.isArray(all[key]) ? all[key].slice() : [];
        const sameIdx = list.findIndex(item => (item.isolationKey || '') === iso && item.value === text);
        if (!promote && sameIdx !== -1) return;
        if (promote && sameIdx === 0) return;
        if (sameIdx >= 0) list.splice(sameIdx, 1);
        list.unshift({ value: text, timestamp: Date.now(), isolationKey: iso });
        const counts = {};
        all[key] = list.filter(item => {
            const bucket = item.isolationKey || '';
            counts[bucket] = (counts[bucket] || 0) + 1;
            return counts[bucket] <= MAX_CELL_HISTORY;
        });
        cellHistoryDirty = true;
    };

    const getCellHistoryForCell = (tableName, rowIdx, colIdx) => {
        const key = `${tableName}-${rowIdx}-${colIdx}`;
        const list = loadCellHistory()[key];
        if (!Array.isArray(list)) return [];
        const iso = getChatIsolationKey();
        return list.filter(item => (item.isolationKey || '') === iso);
    };

    // 使用者送出／生成開始時凍結「回覆前」的表格，這一輪只高亮相對這份快照的差異。
    const freezeTurnBaseline = () => {
        if (stopped || turnBaselineFrozen) return;
        const db = getCore().getDB();
        const data = db?.exportTableAsJson?.();
        if (!snapshotHasSheets(data)) return;
        saveSnapshot(data);
        turnBaselineFrozen = true;
    };

    const generateDiffMap = (currentData) => {
        const lastData = loadSnapshot();
        const diffSet = new Set();
        if (!lastData) return diffSet;
        for (const sheetId in currentData) {
            const newSheet = currentData[sheetId];
            const oldSheet = lastData[sheetId];
            if (!newSheet || !newSheet.name) continue;
            const tableName = newSheet.name;
            if (!oldSheet) {
                if (newSheet.content) {
                     newSheet.content.forEach((row, rIdx) => { if (rIdx > 0) diffSet.add(`${tableName}-row-${rIdx-1}`); });
                }
                continue;
            }
            const newRows = newSheet.content || [];
            const oldRows = oldSheet.content || [];
            newRows.forEach((row, rIdx) => {
                if (rIdx === 0) return;
                const oldRow = oldRows[rIdx];
                if (!oldRow) { diffSet.add(`${tableName}-row-${rIdx-1}`); } else {
                    row.forEach((cell, cIdx) => {
                        if (cIdx === 0) return;
                        const oldCell = oldRow[cIdx];
                        if (String(cell) !== String(oldCell)) {
                            diffSet.add(`${tableName}-${rIdx-1}-${cIdx}`);
                            rememberCellValue(tableName, rIdx - 1, cIdx, oldCell, false);
                        }
                    });
                }
            });
        }
        commitCellHistory();
        return diffSet;
    };

    const dashChangesEnabled = () => getConfig().dashboardHighlightChanges !== false;

    const dashDiffSignature = () => Array.from(currentDiffMap).sort().join('\n');

    const cellTouched = (tableName, rowIdx, colIdx) => {
        if (currentDiffMap.has(`${tableName}-row-${rowIdx}`)) return true;
        return currentDiffMap.has(`${tableName}-${rowIdx}-${colIdx}`);
    };

    const rowTouched = (tableName, rowIdx, row) => {
        if (currentDiffMap.has(`${tableName}-row-${rowIdx}`)) return true;
        if (!row) return false;
        for (let c = 1; c < row.length; c++) {
            if (currentDiffMap.has(`${tableName}-${rowIdx}-${c}`)) return true;
        }
        return false;
    };

    const slotShowsChange = (tables, cfg) => {
        if (!dashChangesEnabled() || !cfg || cfg.isEmpty || !cfg.text || !tables) return false;
        const key = Object.keys(tables).find(k => k.includes(cfg.text));
        const table = key ? tables[key] : null;
        if (!table || !table.rows || !table.rows.length) return false;

        if (cfg.rule === 'kv') {
            let idx = 0;
            if (cfg.card) {
                const foundIdx = table.rows.findIndex(r => r[1] === cfg.card);
                if (foundIdx >= 0) idx = foundIdx;
            }
            const row = table.rows[idx];
            if (!row) return false;
            const colsToShow = (cfg.showCols && cfg.showCols.length > 0) ? cfg.showCols.map(Number) : null;
            for (let i = 1; i < row.length; i++) {
                if (colsToShow && !colsToShow.includes(i)) continue;
                const cell = row[i];
                if (cell === undefined || cell === null || String(cell).trim() === '') continue;
                if (cellTouched(key, idx, i)) return true;
            }
            return false;
        }

        const targetColIdx = (cfg.capCol !== undefined && cfg.capCol !== null) ? parseInt(cfg.capCol, 10) : 1;
        return table.rows.some((row, rIdx) => {
            const val = row[targetColIdx];
            if (val === undefined || val === null || String(val).trim() === '') return false;
            return rowTouched(key, rIdx, row);
        });
    };

    const dashboardHasChanges = (tables) => {
        if (!dashChangesEnabled() || !tables) return false;
        const dashConfig = getDashConfig() || {};
        return Object.keys(dashConfig).some(id => slotShowsChange(tables, dashConfig[id]));
    };

    const ensureDashConfig = (tables) => {
        const dashConfig = getDashConfig() || {};
        if (!tables) return dashConfig;
        let changed = false;
        const autoSetup = [
            { id: 'slot_2_1', kw: '主角信息', rule: 'kv' },
            { id: 'slot_3_1', kw: '全局数据', rule: 'kv' },
            { id: 'slot_4_1', kw: '重要角色', rule: 'capsule', col: 1 },
            { id: 'slot_5_1', kw: '背包', rule: 'capsule', col: 1 },
            { id: 'slot_5_2', kw: '技能', rule: 'capsule', col: 1 },
            { id: 'slot_6_1', kw: '任务', rule: 'capsule', col: 1, capCols: 2 },
            { id: 'slot_6_2', kw: '地点', rule: 'capsule', col: 1, capCols: 2 }
        ];
        autoSetup.forEach(s => {
            if (!dashConfig[s.id]) {
                const k = Object.keys(tables).find(name => name.includes(s.kw));
                if (k && tables[k]) {
                    const t = tables[k];
                    const entry = { isEmpty: false, title: (k.endsWith('表') ? k.slice(0, -1) : k), text: k, rule: s.rule };
                    let valid = false;
                    if (s.rule === 'kv') {
                        if (t.rows && t.rows.length) { entry.card = t.rows[0][1]; }
                        if (s.cols) entry.showCols = s.cols;
                        valid = true;
                    } else if (s.rule === 'capsule') {
                        entry.capCol = s.col;
                        if (s.capCols) entry.capCols = s.capCols;
                        valid = true;
                    }
                    if (valid) { dashConfig[s.id] = entry; changed = true; }
                }
            }
        });
        if (changed) saveDashConfig(dashConfig);
        return dashConfig;
    };

    const applyEmbeddedChangeHint = ($container) => {
        if (!$container || !$container.length) return;
        const changed = $container.find('.acu-dash-changed, .acu-dash-tab-changed').length > 0;
        $container.find('.acu-dash-ctrl-title').toggleClass('acu-dash-header-changed', changed);
        const sig = dashDiffSignature();
        if (!sig) {
            lastAnnouncedDiff = '';
            return;
        }
        if (!dashChangesEnabled() || !changed || sig === lastAnnouncedDiff) return;
        lastAnnouncedDiff = sig;
        const $wrapper = $container.find('.acu-dash-content-wrapper');
        const $header = $container.find('.acu-dash-ctrl-bar');
        $wrapper.css({ 'height': (window.innerWidth <= 768 ? 'auto' : '500px'), 'opacity': '1', 'padding': '0' });
        $header.css({ 'border-radius': '12px 12px 0 0', 'margin-bottom': '-1px' });
        $container.find('#acu-btn-dash-edit-emb').css('display', 'inline-flex');
    };

    const injectDatabaseStyles = (config) => {
        const { $ } = getCore();
        if (!$) return;
        const $style = $('#acu-db-beautify');
        if (config.dbTheme && config.dbTheme !== 'default') {
            const t = THEME_VARS[config.dbTheme] || THEME_VARS.aurora;
            let h = HIGHLIGHT_COLORS[config.highlightColor];
            if (!h && config.highlightColor && String(config.highlightColor).startsWith('#')) {
                h = { main: config.highlightColor, bg: config.highlightColor + '1a' };
            }
            h = h || HIGHLIGHT_COLORS.orange;
            const fontVal = FONTS.find(f => f.id === config.fontFamily)?.val || FONTS[0].val;

            let finalBg0 = t.bgPanel;
            let finalBg1 = t.bgNav;



            const css = `
                <style id="acu-db-beautify">

                    html body .auto-card-updater-popup .button-group.acu-data-mgmt-buttons button,
                    html body .auto-card-updater-popup .button-group.acu-data-mgmt-buttons .button,
                    :not(#z):not(#z) .auto-card-updater-popup .acu-data-mgmt-buttons button,
                    :not(#z):not(#z) .auto-card-updater-popup .acu-data-mgmt-buttons .button {
                        background: ${t.btnBg} !important;
                        color: ${t.textMain} !important;
                        border: 1px solid ${t.border} !important;
                        opacity: 1 !important;
                        box-shadow: none !important;
                    }
                    :not(#z):not(#z) .auto-card-updater-popup .acu-data-mgmt-buttons button:hover,
                    :not(#z):not(#z) .auto-card-updater-popup .acu-data-mgmt-buttons .button:hover {
                        background: ${t.btnHover} !important;
                    }


                    .auto-card-updater-popup .acu-header {
                        box-shadow: none !important;
                        background: ${t.bgNav} !important;
                        border-bottom: 1px solid ${t.border} !important;
                    }


                    .acu-window {
                        background: ${t.bgPanel} !important;
                        box-shadow: ${t.shadow} !important;
                        border: 1px solid ${t.border} !important;
                    }

                    .acu-window .acu-window-header {
                        background: ${t.bgNav} !important;
                        border-bottom: 1px solid ${t.border} !important;
                    }

                    .acu-window .acu-window-title {
                        color: ${t.textMain} !important;
                    }
                    .acu-window .acu-window-title i {
                        color: ${h.main} !important;
                    }
                    .acu-window .acu-window-btn {
                        background: ${t.btnBg} !important;
                        color: ${t.textSub} !important;
                        border: 1px solid ${t.border} !important;
                    }
                    .acu-window .acu-window-btn:hover {
                        background: ${t.btnHover} !important;
                        color: ${t.textMain} !important;
                    }


                    html body .auto-card-updater-popup .acu-tabs-nav,
                    .auto-card-updater-popup .acu-tabs-nav {
                        background: ${t.bgNav} !important;
                        border-color: ${t.border} !important;

                        opacity: 1 !important;
                    }


                    .auto-card-updater-popup .acu-tab-button {
                        color: ${t.textSub} !important;
                        border-radius: 8px !important;
                    }
                    .auto-card-updater-popup .acu-tab-button:hover {
                        background: ${t.btnHover} !important;
                        color: ${t.textMain} !important;
                    }
                    .auto-card-updater-popup .acu-tab-button.active {
                        background: ${t.btnActiveBg} !important;
                        color: ${t.btnActiveText} !important;
                        box-shadow: 0 2px 6px rgba(0,0,0,0.15) !important;
                        border-color: transparent !important;
                    }

                    .acu-window-overlay {
                        background-color: ${t.overlayBg} !important;
                        backdrop-filter: blur(5px) !important;
                    }
                    .auto-card-updater-popup {
                        --acu-bg-0: ${finalBg0} !important;
                        --acu-bg-1: ${finalBg1} !important;
                        --acu-bg-2: ${t.btnBg} !important;
                        --acu-border: ${t.border} !important;
                        --acu-border-2: ${t.border} !important;
                        --acu-text-1: ${t.textMain} !important;
                        --acu-text-2: ${t.textSub} !important;
                        --acu-text-3: ${t.textSub} !important;
                        --acu-accent: ${t.uiColor || t.textMain} !important;
                        --acu-accent-glow: transparent !important;
                        font-family: ${fontVal} !important;
                    }
                                        .auto-card-updater-popup button, .auto-card-updater-popup .button {
                        border-radius: 8px !important;
                        background: ${t.btnBg} !important;
                        color: ${t.textMain} !important;
                        border: 1px solid ${t.border} !important;
                    }
                    .auto-card-updater-popup button:hover, .auto-card-updater-popup .button:hover {
                        background: ${t.btnHover} !important;
                    }
                    .auto-card-updater-popup button.primary, .auto-card-updater-popup .button.primary {
                        background: ${t.btnActiveBg} !important;
                        color: ${t.btnActiveText} !important;
                    }
                    :not(#z):not(#z) .auto-card-updater-popup input:not([type="checkbox"]):not([type="radio"]),
                    :not(#z):not(#z) .auto-card-updater-popup textarea {
                        background-color: ${t.inputBg} !important;
                        color: ${t.textMain} !important;
                        border-color: ${t.border} !important;
                    }
                    /* 修复：下拉框使用主题搭配色边框 (t.border) */
                    :not(#z):not(#z) .auto-card-updater-popup select {
                        background-color: ${t.inputBg} !important;
                        color: ${t.textMain} !important;
                        border: 1px solid ${t.border} !important;
                    }
                    /* 修复：强制设置下拉选项背景色，防止透明导致看不清 */
                    :not(#z):not(#z) .auto-card-updater-popup select option {
                        background-color: ${t.cardBg} !important;
                        color: ${t.textMain} !important;
                    }
                    /* 修复：强制设置输入框占位符颜色，防止美化后说明文字消失 */
                    :not(#z):not(#z) .auto-card-updater-popup input::placeholder,
                    :not(#z):not(#z) .auto-card-updater-popup textarea::placeholder {
                        color: ${t.textSub} !important;
                        opacity: 0.7 !important;
                    }
                    .auto-card-updater-popup [style*="lightgreen"] {
                        color: ${h.main} !important;
                    }
                    /* --- 1. 通用容器美化 --- */
                    .auto-card-updater-popup .acu-card,
                    .auto-card-updater-popup .settings-section {
                        background: ${t.cardBg} !important;
                        border-color: ${t.border} !important;
                        color: ${t.textMain} !important;
                        box-shadow: ${t.shadow} !important;
                    }

                    /* --- 2. 输入组与列表容器美化 --- */
                    .auto-card-updater-popup .prompt-segment,
                    .auto-card-updater-popup .plot-prompt-segment,
                    .auto-card-updater-popup .qrf_worldbook_list,
                    .auto-card-updater-popup .qrf_worldbook_entry_list,
                    .auto-card-updater-popup .checkbox-group,
                    .auto-card-updater-popup .qrf_radio_group {
                        background: ${t.bgNav} !important;
                        border-color: ${t.border} !important;
                        color: ${t.textMain} !important;
                    }

                    /* --- 3. 针对性修复：状态显示框与底部栏 --- */
                    /* 使用属性选择器匹配 ID 结尾，覆盖数据库脚本硬编码的背景色 */
                    .auto-card-updater-popup [id$="-card-update-status-display"],
                    .auto-card-updater-popup [id$="-status-message"],
                    .auto-card-updater-popup [id$="-loop-status-indicator"] {
                        background: ${t.bgNav} !important;
                        border: 1px solid ${t.border} !important;
                        color: ${t.textMain} !important;
                        box-shadow: inset 0 1px 4px rgba(0,0,0,0.05) !important;
                    }

                    /* --- 4. 文本颜色修正 --- */
                    .auto-card-updater-popup .acu-header-sub,
                    .auto-card-updater-popup .notes,
                    .auto-card-updater-popup small.notes,
                    .auto-card-updater-popup label {
                        color: ${t.textSub} !important;
                    }
                    .auto-card-updater-popup h3,
                    .auto-card-updater-popup h4 {
                        color: ${t.textMain} !important;
                        border-bottom-color: ${t.border} !important;
                    }

                    /* 修复表格内的状态文本颜色 */
                    .auto-card-updater-popup [id$="-granular-status-table-body"] td {
                        color: ${t.textMain} !important;
                    }

                    /* 修复 Toggle Switch (0TK开关) 可见性 */
                    .auto-card-updater-popup .toggle-switch .slider {
                        background-color: ${t.border} !important;
                        border: 1px solid ${t.border} !important;
                        opacity: 0.6 !important;
                    }
                    .auto-card-updater-popup .toggle-switch input:checked + .slider {
                        background: ${t.btnActiveBg} !important;
                        border-color: transparent !important;
                        opacity: 1 !important;
                    }
                    .auto-card-updater-popup .toggle-switch .slider:before {
                        background-color: #fff !important;
                        box-shadow: 0 1px 3px rgba(0,0,0,0.3) !important;
                    }

                    /* --- 5. 复选框美化 (Checkboxes) - Theme Adaptive (Gradient Fix) --- */
                    :not(#z) .auto-card-updater-popup input[type="checkbox"] {
                        background-color: ${t.inputBg} !important;
                        border: 1px solid ${t.border} !important;
                        width: 18px !important;
                        height: 18px !important;
                        border-radius: 4px !important;
                        appearance: none !important;
                        -webkit-appearance: none !important;
                        cursor: pointer !important;
                        box-shadow: inset 0 1px 2px rgba(0,0,0,0.1) !important;
                    }
                    :not(#z) .auto-card-updater-popup input[type="checkbox"]:checked {
                        /* 修复：使用 background 简写以支持渐变色主题 (如 Aurora/Sunset) */
                        background: ${t.btnActiveBg} !important;
                        border-color: transparent !important;
                    }
                    :not(#z) .auto-card-updater-popup input[type="checkbox"]:hover {
                        border-color: ${t.textMain} !important;
                    }
!important;
                    }


                </style>
            `;
            if ($style.length) $style.replaceWith(css); else $('head').append(css);
        } else {
            $style.remove();
        }
    };

    const applyConfigStyles = (config) => {
        const { $ } = getCore();
        if (!$) return;
        const $wrapper = $('.acu-wrapper');
        const $embedded = $('.acu-embedded-options-container .acu-option-panel');
        const fontVal = FONTS.find(f => f.id === config.fontFamily)?.val || FONTS[0].val;
        $('#acu-dynamic-font').remove();
        $('head').append(`
            <style id="acu-dynamic-font">
                .acu-wrapper, .acu-edit-dialog, .acu-cell-menu, .acu-nav-container, .acu-data-card, .acu-panel-title, .acu-settings-label, .acu-checkbox-label, .acu-btn-block, .acu-nav-btn, .acu-dash-card, .acu-quick-view-card, .acu-option-panel, .acu-opt-btn, .acu-opt-header, .acu-nice-select, .acu-edit-dialog select, .acu-edit-dialog input, .acu-edit-dialog textarea, .acu-close-pill, .acu-embedded-dashboard-container, .acu-embedded-options-container {
                    font-family: ${fontVal} !important;
                }
            </style>
        `);

        let colorVal = HIGHLIGHT_COLORS[config.highlightColor];
        if (!colorVal && config.highlightColor && String(config.highlightColor).startsWith('#')) {
            colorVal = { main: config.highlightColor, bg: config.highlightColor + '1a' };
        }
        colorVal = colorVal || HIGHLIGHT_COLORS.orange;
        let titleColorVal = 'var(--acu-text-main)';
        if (config.customTitleColor) {
             const tRaw = config.titleColor;
             if (tRaw && String(tRaw).startsWith('#')) {
                 titleColorVal = tRaw;
             } else {
                 titleColorVal = (HIGHLIGHT_COLORS[tRaw] || HIGHLIGHT_COLORS.orange).main;
             }
        }
        const gridCols = config.gridColumns > 0 ? `repeat(${config.gridColumns}, 1fr)` : 'repeat(auto-fill, minmax(110px, 1fr))';

        const cssProps = {
            '--acu-card-width': `${config.cardWidth}px`,
            '--acu-font-size': `${config.fontSize}px`,
            '--acu-opt-font-size': `${config.optionFontSize || 13}px`,
            '--acu-dash-font-size': `${config.dashboardFontSize || 13}px`,
            '--acu-highlight': colorVal.main,
            '--acu-highlight-bg': colorVal.bg,
            '--acu-accent': colorVal.main,
            '--acu-title-color': titleColorVal,
            '--acu-nav-cols': gridCols
        };

        if ($wrapper.length) {
            $wrapper.removeClass(THEMES.map(t => `acu-theme-${t.id}`).join(' '));
            $wrapper.addClass(`acu-theme-${config.theme}`);
            $wrapper.css(cssProps);
            const $display = $('.acu-data-display');
            $display.removeClass('acu-layout-vertical acu-layout-horizontal').addClass(`acu-layout-${config.layout}`);
        }

        if ($embedded.length) {
             $embedded.removeClass(THEMES.map(t => `acu-theme-${t.id}`).join(' '));
             $embedded.addClass(`acu-theme-${config.theme}`);
             $embedded.css(cssProps);
        }
        const $embDash = $('.acu-embedded-dashboard-container');
        if ($embDash.length) {
             $embDash.removeClass(THEMES.map(t => `acu-theme-${t.id}`).join(' '));
             $embDash.addClass(`acu-theme-${config.theme}`);
             $embDash.css(cssProps);
        }

        injectDatabaseStyles(config);
    };

    const addStyles = () => {
        const { $ } = getCore();
        if (!$) return;
        $(`#${SCRIPT_ID}-styles`).remove();
        let themeCss = '';
        Object.keys(THEME_VARS).forEach(k => {
            const t = THEME_VARS[k];
            themeCss += `.acu-theme-${k} { --acu-bg-nav: ${t.bgNav}; --acu-bg-panel: ${t.bgPanel}; --acu-border: ${t.border}; --acu-text-main: ${t.textMain}; --acu-ui-color: ${t.uiColor || t.textMain}; --acu-text-sub: ${t.textSub}; --acu-btn-bg: ${t.btnBg}; --acu-btn-hover: ${t.btnHover}; --acu-btn-active-bg: ${t.btnActiveBg}; --acu-btn-active-text: ${t.btnActiveText}; --acu-table-head: ${t.tableHead}; --acu-table-hover: ${t.tableHover}; --acu-shadow: ${t.shadow}; --acu-card-bg: ${t.cardBg}; --acu-badge-bg: ${t.badgeBg}; --acu-menu-bg: ${t.menuBg}; --acu-menu-text: ${t.menuText}; --acu-input-bg: ${t.inputBg}; --acu-overlay-bg: ${t.overlayBg}; }\n`;
        });

        const styles = `
            <style id="${SCRIPT_ID}-styles">
                /* 国内镜像字体源，无需VPN */
                @import url('https://fonts.loli.net/css2?family=Long+Cang&family=Ma+Shan+Zheng&family=Noto+Sans+SC:wght@400;700&family=Noto+Serif+SC:wght@400;700&family=ZCOOL+KuaiLe&family=Zhi+Mang+Xing&display=swap');


                .acu-badge-pending { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-15deg); width: 80px; height: 80px; border: 4px solid #e74c3c; border-radius: 50%; color: #e74c3c; font-size: 20px; font-weight: 900; display: flex; align-items: center; justify-content: center; z-index: 50; pointer-events: none; opacity: 0.6; box-shadow: inset 0 0 10px rgba(231, 76, 60, 0.2); background: rgba(255,255,255,0.1); }
                @keyframes acu-alert-pulse { 0% { box-shadow: 0 0 0 0 rgba(231, 76, 60, 0.7); } 70% { box-shadow: 0 0 0 10px rgba(231, 76, 60, 0); } 100% { box-shadow: 0 0 0 0 rgba(231, 76, 60, 0); } }
                .acu-btn-save-mode { color: #e74c3c !important; border-color: #e74c3c !important; animation: acu-alert-pulse 2s infinite; }

                .acu-wrapper { --acu-highlight: #d35400; --acu-highlight-bg: rgba(211, 84, 0, 0.1); --acu-title-color: var(--acu-text-main); z-index: 20000; }
                ${themeCss}
                .acu-wrapper { position: relative; width: 100%; margin: 10px 0 10px 0; z-index: 20000; display: flex; flex-direction: column; contain: layout; }
                /* TauriTavern 托管模式：#chat 之外的停靠容器（避免 foreign direct child）。
                   Option 1：在文件流中「固定只佔一條細高度」（恆為 34px，永不隨面板內容改變），
                   因此 #chat 高度恆定 —— 面板顯示/收起/展開都不會讓聊天內容跳動。
                   完整面板以絕對定位浮層向上展開（hover / focus / 點擊釘住時），不佔用流高度、
                   也不擠壓聊天排版；收起時只留一條可見細條。 */
                .acu-managed-host {
                    position: relative;
                    width: 100%; max-width: 100%;
                    height: 34px;              /* 固定細高度：永不改變 → 聊天高度不變 */
                    margin: 4px 0 2px 0;
                    z-index: 20000;
                    display: block;
                    box-sizing: border-box;
                }
                .acu-managed-host::before {
                    content: "";
                    position: absolute; left: 0; right: 0; top: 0; bottom: 0;
                    border-radius: 10px;
                    background: var(--acu-bg-nav, rgba(30,30,40,0.85));
                    border: 1px solid var(--acu-border, rgba(255,255,255,0.15));
                    box-shadow: 0 2px 8px var(--acu-shadow, rgba(0,0,0,0.25));
                    backdrop-filter: blur(6px);
                    z-index: 0;
                }
                .acu-managed-host::after {
                    content: "☰ 酒館面板（移入展開）";
                    position: absolute; left: 0; right: 0; top: 0; bottom: 0;
                    display: flex; align-items: center; justify-content: center;
                    font-size: 12px; letter-spacing: 0.5px;
                    color: var(--acu-text-sub, rgba(255,255,255,0.7));
                    pointer-events: none;
                    z-index: 1;
                }
                /* 完整面板：絕對定位於 host 底部、向上長高，不佔用流高度 */
                .acu-managed-host > .acu-wrapper {
                    position: absolute;
                    left: 0; right: 0; bottom: 0;
                    width: 100%;
                    margin: 0;
                    z-index: 6;
                    opacity: 0; visibility: hidden; transform: translateY(6px);
                    transition: opacity 0.14s ease, transform 0.14s ease;
                    pointer-events: none;
                }
                .acu-managed-host:hover > .acu-wrapper,
                .acu-managed-host:focus-within > .acu-wrapper,
                .acu-managed-host.acu-pinned > .acu-wrapper {
                    opacity: 1; visibility: visible; transform: none;
                    pointer-events: auto;
                }
                .acu-managed-host .acu-data-display { max-height: 42vh; overflow-y: auto; }
                .acu-managed-host.acu-autohide { display: block; }
                /* ===== 悬浮圆点模式（托管 / ball mode）：可拖曳主圆点 + hover 环绕子圆点 ===== */
                .acu-managed-host.acu-ball-host {
                    position: fixed; inset: 0; left: 0; top: 0; right: 0; bottom: 0;
                    width: auto; height: auto; max-width: none; max-height: none;
                    margin: 0; padding: 0; border: 0; background: transparent;
                    box-shadow: none; pointer-events: none; z-index: 800;
                }
                .acu-managed-host.acu-ball-host::before,
                .acu-managed-host.acu-ball-host::after { display: none !important; content: none !important; }
                .acu-managed-host.acu-ball-host > .acu-wrapper {
                    position: static; left: auto; right: auto; bottom: auto; top: auto;
                    width: auto; height: auto; margin: 0; padding: 0;
                    opacity: 1; visibility: visible; transform: none;
                    pointer-events: none; display: block; contain: none; z-index: auto;
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 10020; pointer-events: none; }
                .acu-managed-host.acu-ball-host .acu-ball-hoverpad {
                    position: absolute; left: 0; top: 0; width: 0; height: 0;
                    z-index: 1; pointer-events: none; background: transparent; border-radius: 16px;
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-hoverpad { pointer-events: auto; }
                .acu-managed-host.acu-ball-host .acu-ball-dock:hover .acu-ball-hoverpad { pointer-events: auto; }
                .acu-managed-host.acu-ball-host .acu-ball-main {
                    position: absolute; left: 0; top: 0; width: 44px; height: 44px; padding: 0; margin: 0;
                    transform: translate(-50%, -50%); display: grid; place-items: center;
                    border-radius: 50%; border: 2px solid rgba(255,255,255,0.92); overflow: hidden;
                    background: var(--acu-btn-active-bg, #d35400) url("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAQCAwMDAgQDAwMEBAQEBQkGBQUFBQsICAYJDQsNDQ0LDAwOEBQRDg8TDwwMEhgSExUWFxcXDhEZGxkWGhQWFxb/2wBDAQQEBAUFBQoGBgoWDwwPFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhb/wAARCACEAIQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4BpaO9GaACjvRn0ozQAlLRQKACjFWIrG7l06W+WIC3hdY2kZgMseiqDyxxzgZwOTUSxSH+E1ShJ9CeZdxlFSGGQfwn8qayMvUGhwkt0UncbRR06ig9AcEZ/WpASlpK1/DukXGs3dnpGnQRXeo6rOsNvGrNvhO7GWHTBznJzgKTxTSbdkXTpynLljuZNArp/ij4Y0/wf4pu/D8WtJq09ssWZ7ZNsSuQS6HJJyOMfU5weK5gU5RcZOL3KxFCpQqSpVFaS0a3s16D16UV6F4Rg+EmleHrZPHVv4ovNXuU+0MukywpFbxN/q0bfyXKgOT6OB2NFcUsTZtKEn8v+CdMMDeKbqxXk27/kecnrRSnrUiRwm0dzPtlVhtiKH5x3IPqPQ12JXOAmaKCS2R7dGMgjInViTsII+cH0IPTtz7VXjQvIqDGWYAZOBn61NpN5Pp2oR3luV8yMn5XGVcEYKsO4IJBHoas6nYFdSlEVrNBEZSiRMdxjfqYye+Ox7jBq7c9rLUm9nZlW8tJ7W/ms502zW8jRSKCDtZTgjI4PIrT8N+HbvVZyqFY4413zTP9yJfU/yAHJPArp/AfgDWPEniK00rSrG5vL2+WMwRiI7pN4zuPJwMk/N3xnivrTQ/h58Pvhuun2tzZw61q1mii6Z0EtrbzDl5CnSaXPAB+RABwTmvby/J515bHzOb8R0sGlTh7032/r7v+AfOngH4G+LfFVr9q0bRJIdJLcX+ostvE3v5jY3eu1N3416Pov7MdlGoGq+Lo3lxkw6Zpzz4/wCBuU/lXrXjH4g+Qkc13A9xfXcYbT9MEmH8nOBNK3SGI9FAGT/CD1HDeJdcv20eTV/Fut/YNKD7Vt7ZCiSuBny4Ys5lbHVnJx1JHSvq6GTUKUHKey3fT/g/I24Zhmmbz9rWjyUl/X3ef3XMLUfgB4Ctfkm8ZXcEnTE0dtkfVRITWJr/AOzVJPbtL4d8UabdnGVS9gktN30chkP5iuW8YfGi8tne28KW0eiQDgSx4ku5B6tKR8v0QL+NeZ634u1TVbgve3tzdO5+9cTs5P4sTXz+Z4nCK8KS+f8AwP8Agn6OquT4en7NU+Z97tf19yLfxK+HninwZc7Nd0W4tY2OEuFxJBJ/uyoSp/PNc9bW63+p28CIkAdVR9qswUKPmcjr0BY4/SrMo1STUZ9LQO7RlhcRwS7o8J95iVJUqME7umOa95/ZC8Ki10XUtb1fSYvNluIl0u5uowf3eyQySxseNpBUEjg9O1eHhcJPFVlTXXrY4cJhKWMxXJF8lPVyb1UUldt7fofPupy3ms+IZZmtQLm7n4gt4NvzE8IiD8ABXWaxY658PXTRLaKeLxFqtmHuZYlJltYHziCMjoxAJdl7fKDjdn6e07RPDFr4pu9c0/RrX+1b2QtNqJDNK5xjKBjiPPcqATn615L+0zq0tp4/jvrGCNrjQoEtftF1AjxxyuZGCwowxIxIYFmDKpU4HBNdGPwH9nwvOXvvZeXf8vQ9zEZJTwOCli5VrzlJKNk0+V6t2dmpW+7bzXjOo+HtUsfDunateJaxW+rrLLaFrlDNIsfDEoDuVScgbgNxBxnFUdDs/tupRwsrtGCGl2DJ25HA9ySFA7kgd66rwJ8NfGHjec39lp8kdjPN8+o3CMImcknYmF3TSf7EasfYCvTI4vB/wVaKNIv+Eg8Z7h9j09cP9kmPCyzlCQJOfljUtsz1ZjuXwVWUpOnF3l+C9e35vouh8/h8C6z55e5TW8pbf8G/RLXp5nT+DPg74DtdAiuPiagPiHUCbqa3Gpi3FmjcJBgnkqFwT2OV/horxjxRqml6lrk9744h1TXdcmbN1JYXSpDa+luvysDsGM44BJHOMkroWEo21u3/AIpL8E7L0PSXEOV0/cp4BTitpN6vzfm9zz01o6PDos9rNHqN7dWlzkG3kWESQnjkOAdw7cjP0rPpVOFYHPI9KqEuV3aufMyV1ZOxa+y+RdJuEV3GwJAhlzuH4cqfqPwr3L9k74cTeJmum1exjl0lGEd5FcCRGfhtvlkAbZEcBgwPRmU9RXjOgS3tzNa2sVjbXQidkiRrRXLs+PlJA3MeOMk45x3r9DP2HYb7xD4Kgm1uCNjojGNyGY+btwI1cNkg54IyeE7dK9XLfY0nKvV2ir+vkfKcV4zF0sKqOGXvTaje/wAPn8kvlv0Oms9CsfAnhGO0061S0vpLYRtLGoElnA2SsSsefMfJP+ypPrXlnxA1K20DRn1e7gilcv5On2bcJNNjPzd/LQfM56ngfxV7P48jlv8AVWVcyASlQe8shPzN+eAPYAV81/GGRvE3xNOlW0m7T9Nf7BbsOhw372T/AIE+4/QL6V9jlVSVSHN1er8l2/rbXqfnvDWD/tHNXR3hB69229FfvJ7vttbQpeDLdJra/wDG3iy9mNqga7nmf/WT4+UPjpuY4SNeigjA614R8Z/H9/4q8QyXc2IYUHlWlrGf3drEDwi/zJ6sck16l+1Xr39l+HtM8L2h8pZoxfXCDjCcpAh+ih3/AOBj0r5su5WlmLH1rzeIcylBKhTeiP6CxVelSpRwmG+BWu11ff0XRdBssjSMWY9afYW9xd30NpaRNNcXDiKKNVyXZjgAD1JNRV75+wf4MsdW8War401tSNN8PQrHGccvPLkYX/aCBwPQsp7V8lhqMsTXjT7s+fzDGwwWFniJ7L8W9Evmzktf8EprPixNG+H/AIe1GDTtNH2HUdVuJmC3coIEjMx+UDIOFUc8cHivefDmkR+EPCFp4WjuQfsNsXka5k2sAW3NuBPBY9EHIUAdc11GveI5bvUjB4c0yz0uJWKp5ahpEHoHOWz9Ofeqtn4GuNT1Awx3Eslq+0uscZMrt1YsSOB75r7eFPAZTzYivOza7bLtZaL79e+9/oeG8Bm+ZUvbUsO4UtNZSXNJbq+yjHRN2cne2vR7PwnszcXtyLjTpgiRJJDcyqVy33lCDGTn5eR0A961Piro3hzwr4Usda1Dw34eeWyUQQ3OsQLILW3AyzMzfM3YYJyWaquvajoEHha78JeHdfsm1WC3WK7+x3AmGkW45eV3UkCQgFVXOeSfU15Ydeu/i5rJ1S41HOladLzqmplTbaYg4VljOEnvZANwBBSIEcFq/M8VSrZ1j1mkv4N2uX3ryskk0v5W73tva0U73f3WNxtOjTjQjaX952te+qj6aa9N3Y574v8Ax48S+KLlNC8IR3GmxSxeUsllZE6hdJ/dhiHMMZ9zkjBrP+Fv7PXxK19vtU+m/wDCIadNk3OpajJvv5UP3sDjZkE5+77k17N4U8UeCPh/pM0Hw/8ADkl0wBa61R0CGVu7y3Mg3HJ56AeleO/Gv9oHU9YMtl/an2wE4+y2bstuPZ5D80n0HFe9l2UqhDnrwVGn2dk3/wBurW/4+Z8DxDTzDEJctWKv1afKv8MdOb1+89g8O6l8HvhtpMXhPSdNutWS05nvLeNXWWU/eJckbjwORx2HTFFfLEnhb4ma6qanMhslnXMUVzqMVkdnYrE7q23rg459TRX0CzOEUo08PNx6dNPSx8R/qvl8/eqV6spPd+0au+9lovRHnp61LZzm2uo7hI4naJt22aMOjfVTwR7GojR2r429j6Zq6sza8HqragSwbLAgFW27Tnr7jrxxX6d/s2QT+FfgB4Zt72KGC81WQO6pEIwkZb5Rgd8MefU1+b/wYsoJ9f8Atl8haw05RcXQ/vgEBI/q77V+hJ7V+ifjPUp7b4d+GTdMDMuixTy+WMAuw3ttHbk8V7+BwaxFGNN7N/ld/nY/N+NMZUp1IqmtUnb1bS0/7dbv6o1/Hmu2Oiw6nft882lRfu4FHzS3DKxijX33AZ9ACTwDXzv4D0Gf7ZFLcsJbqXPmMFG0M3ULxnH1/Su58CXF1r2l69f6sF+2W2nyQQqjEqJWVvPcZ6kcR5/2X/vVa8BWSLqUTOo+WUfzr6vLsOsPSnd3at+X+bZ4mV4meW4CtWpr33PV77LRJ/r6ra9/kf8AbDvDL8ZNdgU/u7O4FnGPRYUWMD/x0146K9v/AGtPC+tSfGvxcbTTp54odYmLug4Xed4z+DCvKbHRkCSyXtxGqwj955bb1i/3mHBPoikkn0GTXxmaxqTxO25+t0K0ZptPqa/hC30HT/hvr2ua7p6XlzfbNO0VGkKmKXcsk04x/cQKoJyMy9K9/wDghb3mifBzRfClmPIvNZEmtapcKPmgjlwkQ/3jGq4/3zXiXwz8Mt4x1yK81CKaDwtoijzFB+aVd2RCn96WVs5I9SegAr2nx54pn8JaLMsMltDr2or9pupm5h0yL7qHHcIPkjTqzAkA4r0sqo+yj9ZaskrLz6uXp0R25blWHzLGqWK/gUWpz85fYh69WvJN73Oo8TePvCfw3tltJYWvNU2Arp9u43gdjK+cKD6Z+gNec+KPjH8WPGt5HoOh22lWtpdgsYCnmpDEOskrSAIEUA5YrjiuI+Fml6z468YyRaEqw2Nu3narrOpQrNIynJYtvyoLAHCjnAJLYGa9avD4M+Hnh9po7TNnPKBDayqXm1KYHKtKOrgHBSAYUcM/OFHFUw2Dxk5VKnvS/mey81fbt3f3tfcY/OsdiKCqQXJR1UYxsm7b+89ktpT0itkpSsnehsLq78GJp15qKx6PJGovdRMa2TawcfdUIoMVvzwFXzHHTaDuOlaaNobeEhfWt4SkH7uwgWxWK2TDYfy42PygDJL4yT1JJryHx743lj1L7Z4wea4u2BaDw1a3G10HUG9mX/VjuYY8N/eK9+L8X+PdQ1yRW8RXpvIURUi0XTm+z2UKAfKjsvUD+6v/AH0K9BZrhsHHkoR1XX+tl+PkfJuviMTio4jE12uW2kdrLXlTknJJ9ZK05dm3zLr/AI9eIrG/8jRZvHW/S7cFpbDT4zPLLLnnc2RGABgAZ454NefHxBN4bEQ8P6B/ZMk8Qlg1C9j867kjOQHjZgFQHBwUUHj71UPEni3Vta0qHSZFtLTTLaXzYLCytUhijfGNxwNztgn5nLH3rHnnmnCedNJL5SCNN7k7FHRRnoB6V8/iMdVr1HUejfb9L7fKwsfi44iq5LXbfXb1b+W3oSXtzc39093fXEtzcSndJLM5d3PqSeTRUSfdoribbd2cBHSqCzBVBYk4AA5JoUAnBOB61r+H4UttMutdMoElkUjt0I6zuTtI9dqq7exC+tXGLk7ETmoq533wm0h7/wAS2HhO0AW3sXN/r9xkYygywP8AsxqfLX1kkb1FfYfxy1G5uvhTYyWUrQXD+HEkhkU/NEwZ14+hUV8f/s1eIIrLTfEWgDTZJbrWPs8n29GH7iOFnZo3HXa7MnTuor6L+K+uSj4Hx39qWddAuzpuoIgBb7PcIhR/ZVnTB9pDX2+T0l9SjXXd/LSy/Fo+JzLL5YjNqUai92/325ZN/PVW8ka3wzul06502xlkJiljW2nZjy3mDDMffLEmu48MWjR6iElIRjMEIPVW/wD15/KvGYtVgnuvs8MhJW3jlLDptYcEfkfyr1zw/qK6xYW+rKQJnPl3QH8M643/APfXDj/ePpX0uMgo0uans9PuPoMl4PeNo4jC1FaU7TXqr3XzTb/7dPGv2/8AwC8nxFtfEdpoV3qTa5ZI7rGxEazRARuG2jdnAjPUda8K0n4d6xql5CPE17b6RZxN+706zVZrg+oSFCVUnu0jA+uelfoD8SPD1r8RvhpJo7qn9pW58+yZm2/v1BG0nsHHyk9sg9q+IPFPjLXtD1G50nQ/CRtr63kaKYXCNJLC6nDAooGCCO5Ir5HlwFSHNiZPmjo4pb9tl+qPoMLkGIoYeEMRNw5dHZXk7aadNe7O0ln0LwD4Vhu7yOKzt7TmxsWl8xvMI/1krcGSUj0AAHChRyPFLmbxH8VPiBBpFhE+6+nMirJwFGPmnlI4wqDtwoGF96F9danq+tLNrfn69qt0xt7S0Ri6LK2AB8nBIJGETvjPofefBGl6R8B/hxLqesW6aj4r1NhAlrE24zT8FbRCP4IyVaVl6thRnC58XMszeIXs6a5YLot7f8Hou+/c+hwlCliYrDUl7PDU/em95Pzb6ylslqa+tS6B8JfBGm+FdItZNQ1O6ObfTYuJ9Um7yzEcpECMk98BRgKxHh3i/wAYXY1ye6i1WG9191K3OsRj/RtLQ9YbJRwMdPMHJOdvd2zPiB4u1K51LUJJ9Q+2a1qmV1fUUPAXp9lgxwsSgAEj72MD5R83FruYBBnGc496832k18T1/Benn57nJm+Z/WqvLCPLBWSitklsvNr8Nbats0HvDJG1nYq0cUp/fStzLcH/AGj2H+yOPXJ5rsofBr2nwGvfFdzFt+369BptkSPvCKCSacj6b4B+NV/g54G1jxf4ssdE0eya6vr+YRQRDoSepJ7KBkk9gCa+hv29fD9h4F8K+APhVohFwmjadNcTsi/Pc3c7rvkI9ypxnoOO1edisVGOIpYZP3pNv/t1K9/vsvvIoYFyp89Ts36L/hz5GgsLy41WPTbW0nmu5pRDHbpGTI7k4ChepJPGKjuoJrW6ltriJopoXMckbjDIwOCCPUGunsdaHhCS5m0u4SbxDOjRf2hFJuXTkYYfyXH3pSCVMg4UE7SSdy8oSSxZiSScknqa6ouTb7HkzjBR0ev9fiPTpRSLnFFUZjafbxmSQgSIhVSw3/xEdhwck9qvaToOs6nL5djptxMe52bVH1Y4A/E1o2Wq3vhDVdtlb2dvqlvA8E9ykiXe4uQdyHJRHUYGVPr710UqSupVLqPe35ba/Nepm6kb8sXr2O2/Z+Nho+szjxBqEFpJfrHbx6ax2yugOWc5GFbj5QxBYk+2fT/iaPEGi+FNa1HTzDe6LdxxWmroJxiWOTDpKq8MvI7jg8Hla+evCehalrDyatPcC3022lEl7qN4T5SuT0HeSQ/3Ryf1r6U8Da/4N1HwhZx3Wqadci8tZbaSxu7lTcTRoxyXUfdZlw20/hyK+zyfETlg/Ypcq+zf7V3r1Xont62OapDDxxFOWIdoy0vZtJ7p2Sb0a1t+aOa+Gd/Pc6LZwu8RuLaMC3fd8t1AxJEZPZgwYDPcEeteseA9ak0xy8iS/Z5FVbqHHzbR92RR/fTJHupxXMv4c0a8tk8m+tYooOdPkgiSCa2jIG6OXPyTqSAcnDZ75zVmzeytE/f+NNJcrwxWUEgfTLH/AMeNe4sUlh3RnG7/AK3R9/w7iqWHaeMi4vo4pzi9dGnFO3mml1Wx7ZpWtiFY5Y2WRXAZZEbh17EHv+P6VhfHrwB4f+IFlB4ge0ma+gjKzW4vvItdUIHyJcLGS4OcDeoyRwSB8w4TT/F9tpjQ6b4eh1TxDcX7nyY4oRb28Z/ikMj5KoO7KpB+pFWfin8QJNJs20jwzHbNq0y+W7bi6QPtySzHk4znHYYyMkA/F4vJsVWxHtY1OWK+9p9NLffr6H0OaZnhq8lChTb7yacYryUXacpPpFLlf2pRWpwWieGfD3wynmd7yObW1jkuryeAs9t4aglwClsrE5uJAAisfmOPQEnxj4m+I9Y1vWn1OSJrd2h+z6ZbBtw0205wAe8j5JLdeWP8Qx9afBbwnoGjeG7mLxRp0er3WrEtcjUoVkbc33pnRukh/hHVFAUcls7mr/Cb4E6lM1zL4fvrV3OWW01GVFP4PuAr5TG51hMPiJUPZTaT+JRum++97dF831u+evkmLnh40YU3GO+nfz21/rpG359W2j3UrgBD+Ar0b4L/AAa8WeO9aSy0HSJrogjzZiNsMA9ZJD8qD6nPoDX2R4a+Evwjs5Bc6b4K+0JEctNql3JOn4gskf8A31n6V6d4e1OGG0TR/DNtawwQruZoo1jtbZe7cKqnHsoH+9Xi5jxTRw1JyoUm5f3tEvkm2/TQ8+jw57B80o3a77L1tf8AMwv2efhJ4X+Cfhi61O5mS91dLNptS1FYz+6hUbjHCp5VTjqfmc8nAAFfEP7QmpeLfiRqXif4jDTLiTT7e6X+0btpAIrMO2yG3GTyQuBtXJ6kgCvrT9r/AOJVj4N+Ed1p8aR6hPrCmJEug5W4LY3yy7SCBtPyrkdQO5r89vGmu6zqsyWuo3U3kW3zQWg+SGAEZ+SMYVcgjkDJ7153CsMbiHWzLEv35tJN9IrdJL7uya67HFmtVYam4N+9L8F/XTtYqa6ukW04g0a7ubxDFGXuZofIO8p+8jCBmyoYkBiQSBnAzis6gEg5BIPrRX2cVZWufIt3HJ0ooXGOaKANrR9C0u50BtT1HxRp9g28rFaGOSWd8dyqj5R6Enmoba50PT5t8VjJqjr903hMUOfeNDuI+rD6V61L8C/FM8mH0LwzGx72upXKj8iGrX0D9mXW7pxJqF3oenRdSZZppOPYEoT+Rr3I5Xi3b2dJJ99f10PRx2CqZer4i0P8Wn4O36nl934p8baz4eit5L6Oy0kybbS0t4I4oWdcDCRou4kZ6gE/nXp3wS8Fw2GiyeLfEtzdzQWUg86KWfMajHyxlBwZXJICZJUfMQtd94T+GXwg8GTBtU8Qvrl2BiS3hX7PAfYrEPMcezMB9a6vxl8Z/hNp/hm18Onw3bXsVqmyKwhjCRsdxYHyVBIOT14r3MFga+Hmq1dtvze33/h+p8ZmfEdapP2WEw06zdk5NNJLrytqzdr8t7RW+ux5Fqg/taw0u1tZLq5EQZHsLVk8xnLkgsrffGDxjPfivSU0TUtV0GNdesLbRp7dQZNQm8sXckQH/LSJPkUj/no7A+qt1rkJvjvb2zTWWjeGItNaQYt9K0aFRdTH/pqVBKLj1Yn/AGa4bV/G/iHW9Wi/tm9j/dShoPDemSBl3Z4N1Mcjr2yT6BTXqf2jShUtF3k+i6er/Tc9TC5vmbk1TpqkrdHzS9b6Jee+u0os9W1i+h0Pw+reGENjpt8CJNYmlD3N7tOCsQPKjJ++wCjPyqcgnmNDgktr1r6bTA4/5ZwSyFCvOckNyeeRk5J+Zvmxt5m5+JGk6LqovL25bVNZgwTDYLi3smH9124LD+9g47Acmtux/aP82BjqOgx3TqcK0ohkB9AzGMNUVcbg/hnNfL/gf5n3uQY3DU6kauIq6ra+vz2/NXe+7bl22keMvEkcgSEusXRYjM0gA/4HuruPCl54y1WaNYz9jRjzKYE3f8BAQEmvF4Pj/rj2pvbTw34X0u0LFVuprRypI6hctmRh6Kp/CszXP2lfFH2OS1sdQ3mQYMotktok/wB2NOT9XY/SvmMfRy+abpwin3av/XzPu4cSZdSg5Tknfq4r8FbX8j6g1awsLC8F54l8RSxwwx7vIuLkS3UuOWcKTtiX69K5z4ifHPwh4d8JxvZzo9tcxvNZWlm+83Ow7dzydzu4yeBg4U4NfHA8UeJPF/iSLSYr83N9q8y24kuZFQMWbgM54VAeT0HHSue8Zaws+sGKyR4oLKNLaJWmEo+QEO24AA7nLsCP71fI18pwlSyqtya+SPn8fxdCVLmpxvbSLeyfklpou7b1VtDrf2kfFlz4g+KOsX0zENLLEYVExPlxeSu1fThSBnjBzxzXA2uq6rBqZ1C3vriO7MbIZkchyhTYwJ7grkH2pdTtY/7dksrS8ju18zy47kvhJuwbLYwD79Ko11QhGNOMFskl8j8/xWIqVq8qknrdgKKKKs5WOU8UUq/dopXEfTl98crE6e91Y6aoiX5TNNeErn0AUDJ9ga888S/Frxl4jlaCwgkjgbjCQsqsPoOv/AmNcXD4gvbz9zp2nW8UUI+9IfkiHqTwFqO810IpWe9nv5P7kB8iAf8AAgN7f+O/WvssRnKcUoVWl5Lf0bd/uTPXxmY1sW+epJeqil+STOgca9elY9U1qO2D8C3M+1n9hFAGZvpkVBe3ugaCTbfZb3U7tztNsH+xxEns6xlpm+jOp9qxrvxpqX9krp+l2tlpCMm24lsYys1z/vykl8ewOKxbG3l+W6M32aNWyJySDkf3QOSfp+OK8nEZhGbtTvJ9W9f8k/mjya1Km/tN/h+Wv4r0Ol1/U/Ehc6I1tDpCy8HSNMhEJbj/AJakfMeP+ejE1lTX6aXbG2sJle6YYkniP7uAd1i9W9ZPwXjk07q/Ahe3sleOOX/XSucyz/7x7D/ZH45qjXnVq/M/den9f1skYwpRSslZfn6/16k+oXC3FyZo4YbdWUDyoAQq4GO5JJOMnk9a1/AEvhm3v7m98TrPcQ2sBe1sY8gXc2QFV2H3UHJPTNYNFZQquNTnsn67fd/SOiE+SSZoeJdb1DXdVa+v5VLbQkUUahY4Ix92ONRwqjsB/OqG7g980lFZyk5O7YTnKcnKTu2GaCTgAnp0HpRRSJH3TxyTs8UIhQ4xGGJxx6mmUUUA3diUtFFArjl6UUL06ZopAT393LPiH5Y4YydkMYwi++O59zk1WoorSq/fZUty1CiRacbrYrv5m0BxlRx1x3/GoJ5ZJpN8rl26ZPp6ewooqp6RjYQyg0UVkAUZoooAKTPFFFACikzRRQAuaKKKADtRRRQAoY0UUUAf/9k=") center / cover no-repeat; color: var(--acu-btn-active-text, #fff);
                    cursor: grab; pointer-events: auto; touch-action: none; user-select: none;
                    box-shadow: 0 5px 14px rgba(0,0,0,0.26), 0 0 0 3px var(--acu-highlight-bg, rgba(211,84,0,0.18));
                    font-size: 18px; transition: transform 0.18s ease, box-shadow 0.2s ease, opacity 0.3s ease;
                    z-index: 3;
                }
                .acu-managed-host.acu-ball-host .acu-ball-main i,
                .acu-managed-host.acu-ball-host .acu-ball-main svg { pointer-events: none; display: block; }
                .acu-managed-host.acu-ball-host .acu-ball-main svg { width: 22px; height: 22px; }
                .acu-managed-host.acu-ball-host .acu-ball-main:hover { transform: translate(-50%, -50%) scale(1.06); }
                .acu-managed-host.acu-ball-host .acu-ball-main:active,
                .acu-managed-host.acu-ball-host .acu-ball-main.is-dragging { cursor: grabbing; transform: translate(-50%, -50%) scale(0.96); }
                .acu-managed-host.acu-ball-host .acu-ball-ring { position: absolute; left: 0; top: 0; width: 0; height: 0; pointer-events: none; }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot {
                    position: absolute; left: 0; top: 0; width: auto; height: 32px; max-width: 190px;
                    min-width: 0; padding: 0 14px; margin: 0; box-sizing: border-box;
                    display: flex; align-items: center; justify-content: flex-start; gap: 7px;
                    border-radius: 999px;
                    background: var(--acu-btn-bg, #fff); border: 1px solid var(--acu-border, #ccc);
                    color: var(--acu-text-main, #333); font-size: 12px; line-height: 1; font-weight: 600;
                    white-space: nowrap; overflow: hidden;
                    cursor: pointer; pointer-events: none; opacity: 0;
                    transform: translate(0, -50%) scale(0.85);
                    box-shadow: 0 4px 12px rgba(0,0,0,0.2);
                    transition: transform 0.3s cubic-bezier(0.34,1.56,0.64,1), opacity 0.2s ease, background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
                    transition-delay: calc(var(--i, 0) * 20ms);
                    z-index: 2;
                }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot i { pointer-events: none; font-size: 12px; }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot span { overflow: hidden; text-overflow: ellipsis; }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-subdot-action { border-color: var(--acu-cat, var(--acu-border, #ccc)); color: var(--acu-cat, var(--acu-text-main, #333)); }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot {
                    opacity: 1; pointer-events: auto; transform: translate(0, -50%) scale(1);
                }
                /* 純 CSS backstop：只要指標實體停在主點或任一子點上（含承接層空隙），
                   就靠原生 :hover 顯示子點；即使 JS 收起計時器誤刪了 is-open 也不會消失。 */
                .acu-managed-host.acu-ball-host .acu-ball-dock:hover .acu-ball-ring .acu-subdot {
                    opacity: 1; pointer-events: auto; transform: translate(0, -50%) scale(1);
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot:hover {
                    background: var(--acu-highlight, #d35400); color: #fff; border-color: var(--acu-highlight, #d35400);
                    box-shadow: 0 6px 16px rgba(0,0,0,0.28);
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.active {
                    background: var(--acu-btn-active-bg, #d35400); color: var(--acu-btn-active-text, #fff);
                    border-color: var(--acu-btn-active-bg, #d35400);
                }
                /* 表格群組子圓點：用實心強調色標示，與其他白色藥丸明顯區分 */
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-subgroup {
                    background: var(--acu-highlight, #d35400); color: #fff; border-color: var(--acu-highlight, #d35400);
                    justify-content: center; font-weight: 700;
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-subgroup:hover {
                    background: var(--acu-btn-active-bg, #d35400); border-color: var(--acu-btn-active-bg, #d35400); color: var(--acu-btn-active-text, #fff);
                }
                .acu-managed-host.acu-ball-host .acu-ball-subring {
                    position: absolute; left: 0; top: 0; width: 190px; max-height: 62vh;
                    overflow-y: auto; overflow-x: hidden; box-sizing: border-box;
                    display: flex; flex-direction: column; gap: 6px; padding: 8px;
                    background: transparent; border: none;
                    border-radius: 0; box-shadow: none;
                    z-index: 4; opacity: 0; visibility: hidden; pointer-events: none;
                    transform: scale(0.9); transition: opacity 0.16s ease, transform 0.2s ease;
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.sub-open .acu-ball-subring {
                    opacity: 1; visibility: visible; pointer-events: auto; transform: scale(1);
                }
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill {
                    width: 100%; height: 32px; min-height: 32px; flex: 0 0 auto;
                    display: flex; align-items: center; justify-content: flex-start; gap: 8px;
                    padding: 0 12px; margin: 0; border-radius: 999px; box-sizing: border-box;
                    background: var(--acu-btn-bg, #fff); border: 1px solid var(--acu-border, #ccc);
                    color: var(--acu-text-main, #333); font-size: 12px; font-weight: 600;
                    line-height: 1; text-align: left; white-space: nowrap; overflow: hidden; cursor: pointer;
                }
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill i { font-size: 12px; pointer-events: none; }
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill span { overflow: hidden; text-overflow: ellipsis; }
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill:hover {
                    background: var(--acu-highlight, #d35400); color: #fff; border-color: var(--acu-highlight, #d35400); transform: none;
                }
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill.active {
                    background: var(--acu-btn-active-bg, #d35400); color: var(--acu-btn-active-text, #fff); border-color: var(--acu-btn-active-bg, #d35400);
                }
                /* ===== 子圓點分類配色：統一樣式，僅以顏色區分三類（表格／填表按鍵／其餘）===== */
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-cat-table,
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill.acu-cat-table { --acu-cat: #3ba6ff; --acu-cat-bg: rgba(59,166,255,0.20); }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-cat-form { --acu-cat: #35c07a; --acu-cat-bg: rgba(53,192,122,0.20); }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-cat-other { --acu-cat: #b07bff; --acu-cat-bg: rgba(176,123,255,0.20); }
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-cat-table,
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-cat-form,
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-cat-other,
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill.acu-cat-table {
                    background: var(--acu-cat-bg); border: 1px solid var(--acu-cat); color: var(--acu-cat);
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-cat-table:hover,
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-cat-form:hover,
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-cat-other:hover,
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-subgroup.acu-cat-table:hover,
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill.acu-cat-table:hover {
                    background: var(--acu-cat); color: #fff; border-color: var(--acu-cat); box-shadow: 0 6px 16px rgba(0,0,0,0.28);
                }
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-cat-table.active,
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-cat-form.active,
                .acu-managed-host.acu-ball-host .acu-ball-dock.is-open .acu-ball-ring .acu-subdot.acu-cat-other.active,
                .acu-managed-host.acu-ball-host .acu-ball-subring .acu-subpill.acu-cat-table.active {
                    background: var(--acu-cat); color: #fff; border-color: var(--acu-cat);
                }
                /* 表格群組鈕改為與同類一致的樣式（不再實心大色塊）*/
                .acu-managed-host.acu-ball-host .acu-ball-ring .acu-subdot.acu-subgroup.acu-cat-table {
                    background: var(--acu-cat-bg); color: var(--acu-cat); border-color: var(--acu-cat);
                }
                .acu-managed-host.acu-ball-host .acu-data-display {
                    position: fixed; left: auto; right: auto; bottom: auto; top: auto;
                    width: min(1400px, 96vw); height: auto; max-height: 92vh; margin: 0;
                    z-index: 10015; pointer-events: auto;
                    border-radius: 14px; overflow: hidden;
                }
                .acu-nav-container { display: flex; gap: 0; padding: 6px; background: var(--acu-bg-nav); border: 1px solid var(--acu-border); border-radius: 14px; box-shadow: 0 4px 15px var(--acu-shadow); position: relative; z-index: 20001; backdrop-filter: blur(5px); flex-direction: column; }
                .acu-nav-tabs-area { display: grid; grid-template-columns: var(--acu-nav-cols, repeat(auto-fill, minmax(110px, 1fr))); gap: 6px; width: 100%; }
                .acu-nav-separator { width: 100%; height: 1px; border-top: 1px dashed var(--acu-border); margin: 6px 0 6px 0; opacity: 0.6; }
                .acu-nav-actions-area { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; justify-content: center; align-items: center; background: transparent; padding-top: 4px; position: relative; }
                .acu-nav-btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 4px; padding: 5px 2px; border: 1px solid var(--acu-border); background-origin: border-box; border-radius: 8px; background: var(--acu-btn-bg); color: var(--acu-text-main); font-weight: 600; font-size: 13px; cursor: pointer; transition: all 0.2s ease; user-select: none; text-align: center; white-space: nowrap; overflow: hidden; } .acu-nav-btn i { font-size: 0.85em; }
                .acu-nav-btn span { overflow: hidden; text-overflow: ellipsis; }
                .acu-nav-btn:hover { background: var(--acu-btn-hover); transform: translateY(-2px); }
                .acu-nav-btn.active { background: var(--acu-btn-active-bg); color: var(--acu-btn-active-text); box-shadow: 0 2px 6px rgba(0,0,0,0.15); }
                .acu-action-btn { position: relative; flex: 1 1 0; min-width: 0; height: 34px; display: flex; align-items: center; justify-content: center; gap: 6px; background: var(--acu-btn-bg); border: 1px solid var(--acu-border); border-radius: 10px; color: var(--acu-text-sub); cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,0.05); transition: background .2s ease, color .2s ease, border-color .2s ease, box-shadow .2s ease, transform .15s ease; font-size: 12px; line-height: 1; }
                .acu-action-btn i { font-size: 14px; transition: transform .2s ease; }
                .acu-nav-actions-area #acu-btn-toggle, .acu-nav-actions-area #acu-btn-settings, .acu-nav-actions-area #acu-btn-manual-config { flex: 0 0 46px; }
                .acu-action-btn:hover { background: var(--acu-btn-hover); color: var(--acu-highlight); border-color: var(--acu-highlight); transform: translateY(-1px); box-shadow: 0 4px 12px var(--acu-highlight-bg); }
                .acu-action-btn:hover i { transform: scale(1.12); }
                .acu-action-btn:active { transform: translateY(0) scale(0.97); box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
                .acu-action-btn.acu-manual-btn { flex: 0 1 auto; min-width: 38px; max-width: 140px; padding: 0 8px; gap: 4px; font-size: 11px; }
                .acu-action-btn.acu-manual-btn span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .acu-manual-confirm-pop { position: absolute !important; z-index: 2147483000; width: 300px; max-width: calc(100vw - 16px); box-sizing: border-box; background: var(--acu-bg-panel, #1e1e2e); border: 1px solid var(--acu-border, #444); border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.45); padding: 11px 13px 9px; font-size: 12.5px; line-height: 1.65; color: var(--acu-text-main, #eee); animation: acuMconfIn .12s ease-out; }
                .acu-manual-confirm-pop .acu-mconf-arrow { position: absolute; width: 10px; height: 10px; background: var(--acu-bg-panel, #1e1e2e); border-left: 1px solid var(--acu-border, #444); border-top: 1px solid var(--acu-border, #444); }
                .acu-manual-confirm-pop .acu-mconf-title { font-weight: 700; font-size: 13px; color: var(--acu-title-color, inherit); margin-bottom: 5px; display: flex; align-items: center; gap: 6px; }
                .acu-manual-confirm-pop .acu-mconf-meta { color: var(--acu-text-sub, #aaa); font-size: 11.5px; }
                .acu-manual-confirm-pop .acu-mconf-tables { margin-top: 2px; word-break: break-word; }
                .acu-manual-confirm-pop .acu-mconf-btns { display: flex; gap: 8px; justify-content: flex-end; margin-top: 9px; }
                .acu-manual-confirm-pop .acu-mconf-btn { padding: 4px 12px; border-radius: 7px; border: 1px solid var(--acu-border, #444); background: var(--acu-btn-bg, #2a2a3a); color: var(--acu-text-main, #eee); cursor: pointer; font-size: 12px; }
                .acu-manual-confirm-pop .acu-mconf-btn:hover { border-color: var(--acu-highlight, #d35400); color: var(--acu-highlight, #d35400); }
                .acu-manual-confirm-pop .acu-mconf-primary { background: var(--acu-highlight, #d35400); border-color: var(--acu-highlight, #d35400); color: #fff; font-weight: 700; }
                .acu-manual-confirm-pop .acu-mconf-primary:hover { color: #fff !important; background: var(--acu-highlight, #d35400); border-color: var(--acu-highlight, #d35400); filter: brightness(1.12); }
                @keyframes acuMconfIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
                #acu-btn-save-global:hover { background: var(--acu-btn-active-bg); color: var(--acu-btn-active-text); }

                .acu-option-panel { display: grid; grid-template-columns: var(--acu-opt-cols, repeat(4, 1fr)); gap: 8px; padding: 8px; background: var(--acu-bg-nav); border: 1px solid var(--acu-border); border-radius: 12px; margin-bottom: 8px; backdrop-filter: blur(5px); width: 100%; box-sizing: border-box; z-index: 20001; contain: layout style; transition: opacity 0.15s ease-out; opacity: 1; }
                .acu-opt-btn { background: var(--acu-card-bg); border: 1px solid var(--acu-border); box-shadow: 0 2px 5px var(--acu-shadow); padding: 8px 15px; border-radius: 8px; cursor: pointer; color: var(--acu-text-main); font-size: var(--acu-opt-font-size); transition: all 0.2s; font-weight: 500; user-select: none; text-align: left; width: 100%; overflow: hidden; white-space: pre-wrap; word-break: break-word; min-height: 38px; display: flex; align-items: center; }
                .acu-opt-btn:focus { outline: none; scroll-margin: 0; }
                .acu-opt-btn:hover { background: var(--acu-highlight); color: #fff; transform: translateY(-2px); border-color: var(--acu-highlight); box-shadow: 0 4px 10px var(--acu-highlight-bg); }
                .acu-opt-btn:active { transform: translateY(0); opacity: 0.8; }
                .acu-opt-header { grid-column: 1 / -1; text-align: center; font-size: 12px; font-weight: bold; color: var(--acu-title-color); padding: 2px 0; border-bottom: 1px dashed var(--acu-border); margin-bottom: 4px; opacity: 0.9; }

                .acu-data-display { position: absolute; bottom: calc(100% +  8px); left: 0; right: 0; max-height: 95vh; height: auto; background: var(--acu-bg-panel); border: 1px solid var(--acu-border); border-radius: 12px; box-shadow: 0 12px 40px var(--acu-shadow); display: none; flex-direction: column; z-index: 20002; animation: popUp 0.25s cubic-bezier(0.34, 1.56, 0.64, 1); backdrop-filter: blur(8px); overflow: hidden; }
                .acu-data-display.visible { display: flex; }
                .acu-no-anim { animation: none !important; transform: none !important; }
                @keyframes popUp { from { opacity: 0; transform: translateY(15px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }

                .acu-wrapper *:focus { scroll-margin: 0 !important; scroll-padding: 0 !important; outline: none !important; }
                .acu-nav-btn, .acu-action-btn, .acu-opt-btn, .acu-page-btn, .acu-header-btn, .acu-btn-block, .acu-dialog-btn, .acu-dash-interactive, .acu-grid-item, .acu-full-item, .acu-inline-item, .acu-editable-title, .acu-tab-btn, .acu-close-pill, .acu-cell-menu-item, .acu-slot-setting-btn { -webkit-tap-highlight-color: transparent; }
                .acu-data-display { contain: layout style; }
                .acu-data-display:not(.visible) { visibility: hidden; pointer-events: none; position: absolute; }

                .acu-panel-header { flex: 0 0 auto; display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; background: var(--acu-table-head); border-bottom: 1px solid var(--acu-border); border-radius: 12px 12px 0 0; }
                .acu-panel-title { font-weight: bold; color: var(--acu-text-main); display: flex; align-items: center; gap: 8px; white-space: nowrap; font-size: calc(var(--acu-font-size) + 1px); }
                .acu-header-actions { display: flex; align-items: center; gap: 6px; }
                .acu-search-wrapper { position: relative; display: flex; align-items: center; }
                .acu-search-input { height: 32px; box-sizing: border-box; background: var(--acu-btn-bg); border: 1px solid var(--acu-border); color: var(--acu-text-main); padding: 0 10px; border-radius: 8px; font-size: 12px; width: 100px; transition: all 0.2s; }
                .acu-search-input:focus { width: 140px; outline: none; border-color: var(--acu-highlight); background: var(--acu-input-bg); }
                .acu-search-icon { position: absolute; left: 10px; font-size: 10px; color: var(--acu-text-sub); pointer-events: none; }

                .acu-header-btn { width:  28px; height:  28px; display: flex; align-items: center; justify-content: center; border-radius: 8px; border: 1px solid var(--acu-border); background: var(--acu-btn-bg); color: var(--acu-text-sub); cursor: pointer; transition: all 0.2s; font-size:  12px; flex-shrink: 0; }
                .acu-header-btn:hover { background: var(--acu-btn-hover); color: var(--acu-text-main); transform: translateY(-1px); border-color: var(--acu-highlight); box-shadow: 0 2px 6px var(--acu-shadow); }
                .acu-header-btn:active { background: var(--acu-btn-active-bg); color: var(--acu-btn-active-text); transform: translateY(0); border-color: transparent; }
                .acu-header-btn#acu-btn-close:hover, .acu-header-btn#qv-close:hover { color: #e74c3c; border-color: #e74c3c; background: var(--acu-btn-hover); }
                .acu-header-btn#acu-btn-close i { transform: scale(1.3); transition: transform 0.2s; }

                .acu-panel-content { flex: 1; padding: 15px; padding-bottom: 10px; background: transparent;  overflow-y: auto; overflow-x: hidden; }
                /* 仪表盘面板：内容超出时显示细滚动条，提示可滚动 */
                .acu-dash-panel-content { scrollbar-width: thin; scrollbar-color: var(--acu-border) transparent; }
                .acu-dash-panel-content::-webkit-scrollbar { width: 6px; }
                .acu-dash-panel-content::-webkit-scrollbar-track { background: transparent; }
                .acu-dash-panel-content::-webkit-scrollbar-thumb { background-color: var(--acu-border); border-radius: 3px; }
                .acu-dash-panel-content::-webkit-scrollbar-thumb:hover { background-color: var(--acu-text-sub); }
                .acu-panel-content::-webkit-scrollbar, .acu-dash-container::-webkit-scrollbar, .acu-edit-textarea::-webkit-scrollbar, .acu-card-edit-input::-webkit-scrollbar, .acu-settings-content::-webkit-scrollbar, .acu-quick-view-body::-webkit-scrollbar, .acu-dash-npc-grid::-webkit-scrollbar { width: 6px; height: 6px; }

                .acu-panel-content::-webkit-scrollbar-thumb,
                .acu-dash-container::-webkit-scrollbar-thumb,
                .acu-edit-textarea::-webkit-scrollbar-thumb,
                .acu-card-edit-input::-webkit-scrollbar-thumb,
                .acu-settings-content::-webkit-scrollbar-thumb,
                .acu-quick-view-body::-webkit-scrollbar-thumb,
                .acu-dash-npc-grid::-webkit-scrollbar-thumb {
                    background-color: transparent;
                    border-radius: 3px;
                    transition: background-color 0.2s;
                }
                .acu-show-scroll::-webkit-scrollbar-thumb {
                    background-color: var(--acu-text-sub) !important;
                }



                .acu-panel-footer { flex: 0 0 auto; padding: 8px; border-top: 1px dashed var(--acu-border); background: var(--acu-table-head); display: flex; justify-content: center; align-items: center; gap: 5px; flex-wrap: wrap; }
                .acu-page-btn { padding: 4px 10px; min-width: 32px; height: 28px; border-radius: 4px; border: 1px solid var(--acu-border); background: var(--acu-btn-bg); color: var(--acu-text-main); cursor: pointer; font-size: 12px; display: flex; align-items: center; justify-content: center; transition: all 0.2s; }
                .acu-page-btn:hover:not(:disabled):not(.active) { background: var(--acu-btn-hover); color: var(--acu-text-main); transform: translateY(-1px); }
                .acu-page-btn.active { background: var(--acu-btn-active-bg); color: var(--acu-btn-active-text); border-color: transparent; box-shadow: 0 2px 6px rgba(0,0,0,0.15); font-weight: bold; }
                .acu-page-btn:disabled { opacity: 0.5; cursor: not-allowed; }
                .acu-page-info { font-size: 12px; color: var(--acu-text-sub); margin: 0 10px; }

                /* 高度自适应：内容少时撑满面板(min-height:100%)，内容多时随内容增高、由外层滚动，避免被 overflow:hidden 裁切 */
                .acu-dash-container { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 0; height: auto; min-height: 100%; padding: 0; overflow: visible; box-sizing: border-box; font-size: var(--acu-dash-font-size, var(--acu-font-size)); } .acu-dash-col { display: flex; flex-direction: column; gap: 0; height: auto; min-height: 100%; overflow: visible; }
                @media (max-width: 768px) { .acu-dash-container { grid-template-columns: 1fr; overflow-y: auto; display: flex; flex-direction: column; height: auto; } .acu-dash-col { height: auto; flex: none; overflow: visible; } }
                .acu-dash-card { background: var(--acu-card-bg); border-radius: 0; border: none; padding: 16px; display: flex; flex-direction: column; gap: 12px; box-shadow: none; overflow: visible; }
                .acu-dash-empty-group { flex: 0 0 auto; }
                .acu-dash-empty-add { width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 10px; border-radius: 8px; border: 1px dashed var(--acu-border); background: transparent; color: var(--acu-text-sub); font-size: 12px; line-height: 1; cursor: pointer; transition: all 0.2s; }
                .acu-dash-empty-add:hover { color: var(--acu-highlight); border-color: var(--acu-highlight); background: var(--acu-btn-hover); }
                .acu-dash-empty-add i { font-size: 11px; }
                .acu-dash-title { font-size: var(--acu-dash-font-size, var(--acu-font-size)); font-weight: bold; color: var(--acu-text-main); border-bottom: 1px dashed var(--acu-border); padding-bottom: 8px; margin-bottom: 4px; display: flex; justify-content: center; align-items: center; }
                .acu-dash-char-info { display: flex; flex-direction: column; gap: 10px; } @media (min-width: 769px) { .acu-dash-top-kv { display: grid !important; grid-template-columns: 1fr 1fr; } }
                .acu-dash-stat-row { display: flex; justify-content: space-between; align-items: center; padding: 8px; background: var(--acu-btn-bg); border-radius: 8px; }
                .acu-dash-stat-label { color: var(--acu-text-sub); font-size: 0.9em; }
                .acu-dash-stat-val { color: var(--acu-text-main); font-weight: bold; font-size: 1.1em; }
                .acu-dash-npc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; height: auto; overflow-y: visible; padding-right: 4px; align-content: start; }


                .acu-dash-npc-item { background: var(--acu-table-head); padding: 10px; border-radius: 8px; cursor: default; text-align: center; border: 1px solid transparent; transition: all 0.2s; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--acu-text-main); font-size: 1em; }
                .acu-dash-npc-item:hover { border-color: var(--acu-highlight); color: var(--acu-highlight); background: var(--acu-btn-bg); }
                .acu-dash-sub-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: auto; }
                .acu-dash-list-item { padding: 6px 0; border-bottom: 1px solid var(--acu-border); color: var(--acu-text-sub); font-size: 1em; display: flex; align-items: center; gap: 6px; cursor: default; }
                .acu-dash-list-item:hover { color: var(--acu-text-main); padding-left: 4px; }
                .acu-dash-list-item i { font-size: 0.8em; color: var(--acu-highlight); }

                .acu-dash-interactive { cursor: pointer !important; position: relative; }
                .acu-tab-content-container .acu-dash-stat-row,
                .acu-tab-content-container .acu-dash-npc-item { position: relative; }
                .acu-dash-insert-btn { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 22px; height: 22px; padding: 0; margin: 0; border-radius: 6px; border: 1px solid var(--acu-border); background: var(--acu-card-bg, var(--acu-btn-bg)); color: var(--acu-text-sub); cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 11px; line-height: 1; z-index: 3; opacity: 0; pointer-events: none; box-shadow: 0 1px 4px var(--acu-shadow); transition: opacity 0.15s, color 0.15s, border-color 0.15s, background 0.15s; }
                .acu-tab-content-container .acu-dash-stat-row:hover .acu-dash-insert-btn,
                .acu-tab-content-container .acu-dash-npc-item:hover .acu-dash-insert-btn,
                .acu-quick-view-body .acu-qv-row:hover .acu-dash-insert-btn,
                .acu-dash-insert-btn:focus-visible { opacity: 1; pointer-events: auto; }
                .acu-dash-insert-btn:hover { color: var(--acu-highlight); border-color: var(--acu-highlight); background: var(--acu-btn-hover); }
                .acu-qv-row { position: relative; min-width: 0; }
                @media (hover: none) {
                    .acu-tab-content-container .acu-dash-insert-btn,
                    .acu-quick-view-body .acu-dash-insert-btn { opacity: 1; pointer-events: auto; }
                }


                .acu-tab-header { display: flex; gap: 5px; border-bottom: 1px solid var(--acu-border); margin-bottom: 10px; }
                .acu-tab-btn { padding: 6px 12px; cursor: pointer; font-size: var(--acu-dash-font-size, var(--acu-font-size)); font-weight: bold; color: var(--acu-text-sub); border-bottom: none; transition: all 0.2s; flex: 1; text-align: center; }
                .acu-tab-btn:hover { color: var(--acu-text-main); background: var(--acu-table-hover); border-radius: 4px 4px 0 0; }
                .acu-tab-btn.active { color: var(--acu-highlight);  }
                .acu-tab-pane { display: none; animation: fadeIn 0.3s; }
                .acu-tab-pane.active { display: block; }
                @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
                .acu-dash-stat-row.acu-dash-changed, .acu-dash-npc-item.acu-dash-changed { border-color: var(--acu-highlight) !important; }
                .acu-quick-view-card .acu-inline-item.acu-dash-changed, .acu-quick-view-card .acu-full-item.acu-dash-changed, .acu-quick-view-card .acu-grid-item.acu-dash-changed { border: 1px solid var(--acu-highlight, #d35400) !important; border-radius: 8px; }
                .acu-quick-view-card .acu-inline-item.acu-dash-changed { margin: 4px 0; }
                .acu-dash-tab-changed::after, .acu-dash-header-changed::after, .acu-nav-btn.acu-dash-nav-changed::after { content: ''; display: inline-block; width: 7px; height: 7px; margin-left: 6px; border-radius: 50%; background: var(--acu-highlight); vertical-align: middle; flex: 0 0 auto; }

                .acu-quick-view-overlay { position: fixed !important; top: 0; left: 0; right: 0; bottom: 0; width: 100vw; height: 100vh; background: var(--acu-overlay-bg) !important; z-index: 2147483639 !important; display: flex !important; justify-content: center !important; align-items: center !important; backdrop-filter: blur(4px); }
                .acu-quick-view-card { background: var(--acu-card-bg); border-radius: 12px; border: 1px solid var(--acu-border); box-shadow: 0 15px 50px var(--acu-shadow); width: 90%; max-width: 450px; max-height: 80vh; display: flex; flex-direction: column; overflow: hidden; animation: popUp 0.3s cubic-bezier(0.34, 1.56, 0.64, 1); color: var(--acu-text-main); }
                .acu-quick-view-header { padding: 5px; background: var(--acu-table-head); border-bottom: 1px solid var(--acu-border); font-weight: bold; display: flex; justify-content: space-between; align-items: center; font-size: 1.1em; color: var(--acu-text-main); }
                .acu-quick-view-body { padding: 15px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; scrollbar-width: thin; }



                .acu-layout-vertical .acu-card-grid { display: flex; flex-wrap: wrap; justify-content: center; gap: 14px; }
                .acu-layout-vertical .acu-data-card { flex: 0 0 var(--acu-card-width, 280px); width: var(--acu-card-width, 280px); }
                .acu-layout-horizontal .acu-panel-content { display: block; white-space: nowrap; overflow-x: auto !important; overflow-y: hidden; }
                .acu-layout-horizontal .acu-card-grid { display: inline-flex; flex-wrap: nowrap; gap: 14px; height: 100%; align-items: flex-start; padding-bottom: 10px; min-width: 100%; }
                .acu-layout-horizontal .acu-data-card { flex: 0 0 var(--acu-card-width, 280px); width: var(--acu-card-width, 280px); max-height: 98%; overflow-y: auto; white-space: normal; }

                .acu-data-card { background: var(--acu-card-bg); border: 1px solid var(--acu-border); box-shadow: 0 2px 8px var(--acu-shadow); border-radius: 12px; transition: all 0.25s ease; display: flex; flex-direction: column; position: relative; overflow: hidden; }

                .acu-card-checkbox, .acu-reverse-check, .acu-kv-col-check {
                    appearance: none !important;
                    -webkit-appearance: none !important;
                    width: 18px !important;
                    height: 18px !important;
                    border: 1px solid var(--acu-border) !important;
                    border-radius: 4px !important;
                    background-color: var(--acu-input-bg) !important;
                    cursor: pointer !important;
                    position: relative !important;
                    box-sizing: border-box !important;
                    margin: 0 !important;
                    display: inline-block !important;
                    box-shadow: inset 0 1px 2px rgba(0,0,0,0.1) !important;
                }
                .acu-card-checkbox {
                    position: absolute !important;
                    right: 10px !important;
                    top: 50% !important;
                    transform: translateY(-50%) !important;
                    z-index: 10 !important;
                }
                .acu-card-checkbox:checked, .acu-reverse-check:checked, .acu-kv-col-check:checked {
                    background: var(--acu-ui-color, var(--acu-highlight, #0ea5e9)) !important;
                    border-color: var(--acu-ui-color, var(--acu-highlight, #0ea5e9)) !important;
                    box-shadow: 0 0 5px var(--acu-ui-color, var(--acu-highlight, #0ea5e9)) !important;
                }
                .acu-card-checkbox:checked::after, .acu-reverse-check:checked::after, .acu-kv-col-check:checked::after {
                    content: '' !important;
                    position: absolute !important;
                    left: 6px !important;
                    top: 2px !important;
                    width: 4px !important;
                    height: 8px !important;
                    border: solid white !important;
                    border-width: 0 2px 2px 0 !important;
                    transform: rotate(45deg) !important;
                }

                .acu-layout-vertical .acu-data-card:hover { transform: translateY(-4px); box-shadow: 0 8px 25px var(--acu-shadow); z-index: 5; }
                .acu-card-header { padding: 6px 24px; background: var(--acu-table-head); border-bottom: 1px dashed var(--acu-border); border-radius: 12px 12px 0 0; font-weight: bold; color: var(--acu-text-main); font-size: 14px; display: flex; justify-content: center; align-items: center; position: relative; flex: 0 0 auto; }
                .acu-editable-title { cursor: pointer; border-bottom: 1px dashed transparent; transition: all 0.2s; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(var(--acu-font-size) + 1px); font-weight: 800; text-align: center; width: 100%; padding: 2px 5px; border-radius: 4px; color: var(--acu-text-main); }
                .acu-editable-title:hover { background: var(--acu-table-hover); color: var(--acu-text-main); }
                .acu-card-index { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); font-size: 10px; color: var(--acu-text-sub); font-weight: normal; background: var(--acu-badge-bg); padding: 1px 6px; border-radius: 8px; opacity: 0.8; }
                .acu-card-body { padding: 0; display: flex; flex-direction: column; gap: 0; font-size: var(--acu-font-size, 13px); }
                .acu-card-main-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 12px; }
                .acu-grid-item { display: flex; flex-direction: column; gap: 2px; padding: 4px 6px; border-radius: 6px; cursor: pointer; overflow: hidden; border: 1px solid var(--acu-border); background: rgba(0,0,0,0.02); }
                .acu-grid-item:hover { background: var(--acu-table-hover); }
                .acu-grid-label { font-size: var(--acu-font-size, 13px); color: var(--acu-text-sub); font-weight: bold; text-transform: uppercase; letter-spacing: 0.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .acu-grid-value { font-size: var(--acu-font-size, 13px); color: var(--acu-text-main); font-weight: 500; white-space: pre-wrap; word-break: break-word; line-height: 1.35; }
                .acu-card-full-area { display: flex; flex-direction: column; gap: 0; padding: 0 12px 10px 12px; }
                .acu-full-item { display: flex; flex-direction: column; gap: 2px; padding: 4px 6px; border-radius: 6px; border: 1px solid var(--acu-border); background: rgba(0,0,0,0.02); cursor: pointer; margin-top: 4px; }
                .acu-full-item:hover { background: var(--acu-table-hover); }
                .acu-full-label { font-size: var(--acu-font-size, 13px); color: var(--acu-text-sub); font-weight: bold; }
                .acu-full-value { font-size: var(--acu-font-size, 13px); color: var(--acu-text-main); line-height: 1.4; word-break: break-all; white-space: pre-wrap; max-height: var(--acu-text-max-height, 80px); overflow-y: var(--acu-text-overflow, auto); scrollbar-width: none; }

                .acu-inline-item { display: block; padding: 2px 8px; border-bottom: 1px dashed var(--acu-border); cursor: pointer; max-height: var(--acu-text-max-height, 80px); overflow-y: var(--acu-text-overflow, auto); scrollbar-width: none; }
                .acu-inline-item:last-child { border-bottom: none; }
                .acu-quick-view-body .acu-inline-item { border-bottom: 1px dashed var(--acu-border); }
                .acu-quick-view-body .acu-card-full-area > .acu-qv-row:last-child .acu-inline-item { border-bottom: none; }
                .acu-inline-item:hover { background: var(--acu-table-hover); }
                .acu-inline-label { display: inline; color: var(--acu-text-sub); font-weight: bold; font-size: var(--acu-font-size, 13px); line-height: 1.4; margin-right: 4px; }
                .acu-inline-label::after { content: '：'; }
                .acu-inline-value { display: inline; color: var(--acu-text-main); font-size: var(--acu-font-size, 13px); line-height: 1.4; word-break: break-word; white-space: pre-wrap; }
                .acu-cell-char-count { display: inline-block; margin-left: 8px; padding: 0 6px; border-radius: 8px; background: var(--acu-badge-bg, var(--acu-table-head)); color: var(--acu-text-sub); font-size: calc(var(--acu-font-size, 13px) - 2px); font-weight: normal; line-height: 1.5; white-space: nowrap; vertical-align: middle; user-select: none; }
                .acu-full-label .acu-cell-char-count, .acu-grid-label .acu-cell-char-count { margin-left: 6px; text-transform: none; letter-spacing: normal; }
                .acu-cell-char-count.acu-char-count-low, .acu-cell-char-count.acu-char-count-over { background: rgba(231, 76, 60, 0.16); color: #e74c3c; border: 1px solid rgba(231, 76, 60, 0.55); font-weight: 600; }
                .acu-cell-char-count.acu-char-count-mid, .acu-cell-char-count.acu-char-count-warn { background: rgba(241, 196, 15, 0.18); color: #d4a017; border: 1px solid rgba(241, 196, 15, 0.6); font-weight: 600; }
                .acu-cell-char-count.acu-char-count-high { background: rgba(39, 174, 96, 0.16); color: #27ae60; border: 1px solid rgba(39, 174, 96, 0.55); font-weight: 600; }
                .acu-theme-dark .acu-cell-char-count.acu-char-count-low, .acu-theme-cyber .acu-cell-char-count.acu-char-count-low, .acu-theme-aurora .acu-cell-char-count.acu-char-count-low, .acu-theme-starship .acu-cell-char-count.acu-char-count-low,
                .acu-theme-dark .acu-cell-char-count.acu-char-count-over, .acu-theme-cyber .acu-cell-char-count.acu-char-count-over, .acu-theme-aurora .acu-cell-char-count.acu-char-count-over, .acu-theme-starship .acu-cell-char-count.acu-char-count-over { color: #ff7b6b; }
                .acu-theme-dark .acu-cell-char-count.acu-char-count-mid, .acu-theme-cyber .acu-cell-char-count.acu-char-count-mid, .acu-theme-aurora .acu-cell-char-count.acu-char-count-mid, .acu-theme-starship .acu-cell-char-count.acu-char-count-mid,
                .acu-theme-dark .acu-cell-char-count.acu-char-count-warn, .acu-theme-cyber .acu-cell-char-count.acu-char-count-warn, .acu-theme-aurora .acu-cell-char-count.acu-char-count-warn, .acu-theme-starship .acu-cell-char-count.acu-char-count-warn { color: #ffd54f; }
                .acu-theme-dark .acu-cell-char-count.acu-char-count-high, .acu-theme-cyber .acu-cell-char-count.acu-char-count-high, .acu-theme-aurora .acu-cell-char-count.acu-char-count-high, .acu-theme-starship .acu-cell-char-count.acu-char-count-high { color: #5ee08a; }
                .acu-grid-item.acu-highlight-changed,
                .acu-full-item.acu-highlight-changed,
                .acu-inline-item.acu-highlight-changed,
                .acu-editable-title.acu-highlight-changed {
                    border: 1px solid var(--acu-highlight) !important;
                    border-radius: 8px;
                }
                .acu-data-card.acu-highlight-changed { border-color: var(--acu-highlight) !important; }
                @keyframes acu-shake { 0% { transform: rotate(0deg); } 25% { transform: rotate(10deg); } 50% { transform: rotate(0deg); } 75% { transform: rotate(-10deg); } 100% { transform: rotate(0deg); } }

                .acu-menu-backdrop { position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: transparent; z-index: 2147483640; }
                .acu-cell-menu { position: fixed !important; background: var(--acu-menu-bg) !important; border: 1px solid var(--acu-border) !important; color: var(--acu-text-main) !important; box-shadow: 0 6px 20px var(--acu-shadow) !important; z-index: 2147483647 !important; border-radius: 8px; overflow: hidden; min-width: 150px; backdrop-filter: blur(5px); }
                .acu-cell-menu-item { padding: 12px 16px; cursor: pointer; font-size: 14px; display: flex; gap: 12px; align-items: center; color: var(--acu-text-main); font-weight: 500; background: transparent; }
                .acu-cell-menu-item:hover { background-color: var(--acu-table-hover); }
                .acu-cell-menu-item#act-delete, .acu-cell-menu-item#dash-act-delete { color: #e74c3c; }
                .acu-cell-menu-item#act-history { color: #2980b9; }
                .acu-history-dialog { width: 90%; max-width: 520px; height: auto; }
                .acu-history-hint { margin: 0 0 12px; font-size: 12px; color: var(--acu-text-sub); line-height: 1.5; }
                .acu-history-list { display: flex; flex-direction: column; gap: 8px; }
                .acu-history-item { display: flex; flex-direction: column; align-items: stretch; gap: 4px; width: 100%; text-align: left; padding: 10px 12px; border: 1px solid var(--acu-border); border-radius: 8px; background: var(--acu-input-bg); color: var(--acu-text-main); cursor: pointer; font: inherit; }
                .acu-history-item:hover { background: var(--acu-table-hover); }
                .acu-history-time { font-size: 12px; color: var(--acu-text-sub); }
                .acu-history-value { white-space: pre-wrap; word-break: break-word; max-height: 96px; overflow: auto; }

                .acu-edit-overlay { position: fixed !important; top: 0; left: 0; right: 0; bottom: 0; width: 100vw; height: 100vh; background: var(--acu-overlay-bg) !important; z-index: 2147483646 !important; display: flex !important; justify-content: center !important; align-items: center !important; backdrop-filter: blur(2px); }
                .acu-edit-dialog { background-color: var(--acu-bg-panel) !important; width: 90%; max-width: 900px; max-height: 85vh; border-radius: 12px; display: flex; flex-direction: column; box-shadow: 0 15px 50px var(--acu-shadow); color: var(--acu-text-main) !important; border: 1px solid var(--acu-border); margin: auto !important; overflow: hidden; padding: 0; }
                .acu-edit-title { flex: 0 0 auto; margin: 0; padding: 20px 24px; font-size: 16px; font-weight: bold; color: var(--acu-text-main); border-bottom: 1px solid var(--acu-border); }
                .acu-settings-content { flex: 1; overflow-y: auto; padding: 20px 24px; display: block; }
                .acu-edit-textarea { width: 100%; flex: 1; min-height: 260px; max-height: none; padding: 12px; border: 1px solid var(--acu-border); background-color: var(--acu-input-bg) !important; color: var(--acu-text-main) !important; border-radius: 6px; resize: vertical; box-sizing: border-box; font-size: 14px; line-height: 1.5; font-family: monospace; overflow-y: auto; }
                .acu-dialog-btns { flex: 0 0 auto; display: flex; justify-content: center; gap: 20px; padding: 16px 24px; border-top: 1px solid var(--acu-border); background: var(--acu-bg-panel); }
                .acu-dialog-btn { background: none; border: none; cursor: pointer; font-size: 14px; font-weight: bold; display: flex; align-items: center; gap: 6px; color: var(--acu-text-sub); transition: color 0.2s; }
                .acu-order-controls { display: none; width: 100%; text-align: center; background: var(--acu-table-head); padding: 5px; margin-bottom: 5px; border-radius: 4px; border: 1px dashed var(--acu-border); }
                .acu-order-controls.visible { display: block; }
                .acu-nav-container.editing-order .acu-nav-btn, .acu-nav-container.editing-order .acu-action-btn { border: 1px dashed #f0ad4e; cursor: grab; opacity: 0.8; }
                .acu-divider { width: 1px; height: 18px; background: var(--acu-border); margin: 0 6px; }
                .acu-nav-container.collapsed > *:not(.acu-nav-actions-area) { display: none !important; }
                .acu-nav-container.collapsed { width: 100%; justify-content: center; padding: 8px 6px; flex-direction: column; gap: 0; height: auto; transition: all 0.2s cubic-bezier(0.25, 0.8, 0.25, 1); }
                .acu-nav-container.collapsed.acu-collapse-pill { width: auto !important; border-radius: 50px; padding: 8px 12px; margin-top: 5px; box-shadow: 0 5px 15px var(--acu-shadow); background: var(--acu-bg-nav); border: 1px solid var(--acu-border); }
                .acu-nav-container.collapsed.acu-collapse-pill.acu-pill-center { align-self: center; }
                .acu-nav-container.collapsed.acu-collapse-pill.acu-pill-left { align-self: flex-start; margin-left: 15px; }
                .acu-nav-container.collapsed.acu-collapse-pill.acu-pill-right { align-self: flex-end; margin-right: 15px; }
                .acu-nav-container.collapsed.acu-collapse-pill:hover { transform: scale(1.05); border-color: var(--acu-highlight); color: var(--acu-highlight); }
                .acu-nav-container.collapsed.acu-collapse-pill .acu-nav-actions-area { width: auto; }
                .acu-nav-container.collapsed #acu-btn-toggle, .acu-nav-container.collapsed #acu-btn-settings { flex: 0 0 44px; width: auto; height: 34px; pointer-events: auto; }

                .acu-height-drag-handle { cursor: ns-resize !important; touch-action: none; }
                .acu-height-drag-handle.active { color: var(--acu-highlight); background: var(--acu-table-hover); }

                .acu-btn-block { width: 100%; padding: 10px; background: var(--acu-table-head); color: var(--acu-text-main); border: 1px solid var(--acu-border); border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 10px; }





                .acu-switch { position: relative; display: inline-block; width: 40px; height: 22px; flex-shrink: 0; -webkit-tap-highlight-color: transparent; }
                .acu-switch input { opacity: 0; width: 0; height: 0; }
                .acu-switch-slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #ccc; transition: .3s; border-radius: 22px; }
                .acu-switch-slider:before { position: absolute; content: ""; height: 16px; width: 16px; left: 3px; bottom: 3px; background-color: white; transition: .3s; border-radius: 50%; }
                .acu-switch input:checked + .acu-switch-slider { background-color: var(--acu-highlight); opacity: 1; box-shadow: 0 0 8px var(--acu-highlight); filter: brightness(1.3); }
                .acu-switch input:checked + .acu-switch-slider:before { transform: translateX(18px); }

                .acu-card-edit-field { margin-bottom: 10px; }
                .acu-card-edit-label { display: block; font-size: 12px; color: var(--acu-highlight); font-weight: bold; margin-bottom: 4px; }
                .acu-card-edit-input { width: 100%; min-height: 38px; padding: 8px; border: 1px solid var(--acu-border); background: var(--acu-input-bg); color: var(--acu-text-main); border-radius: 6px; resize: none; overflow-y: hidden; line-height: 1.4; font-family: inherit; font-size: 14px; box-sizing: border-box; }
                .acu-card-edit-input:focus { border-color: var(--acu-highlight); outline: none; }
                .acu-cell-menu-item#act-edit-card { color: var(--acu-highlight); }
                .acu-cell-menu-item#dash-act-edit { color: var(--acu-highlight); }
                .acu-cell-menu-item#act-insert { color: #2980b9; }
                .acu-wrapper button:focus, .acu-edit-dialog button:focus, .acu-cell-menu button:focus { outline: none !important; }


                .acu-nav-container {
                    backdrop-filter: blur(16px) saturate(150%);
                    -webkit-backdrop-filter: blur(16px) saturate(150%);
                }
                .acu-data-display {
                    backdrop-filter: blur(20px) saturate(180%);
                    -webkit-backdrop-filter: blur(20px) saturate(180%);
                }

                .acu-theme-aurora .acu-data-card::before, .acu-theme-sunset .acu-data-card::before, .acu-theme-starship .acu-data-card::before, .acu-theme-sky .acu-data-card::before {
                    content: ''; position: absolute; top: 0; left: 0; right: 0; bottom: 0;
                    background: linear-gradient(135deg, var(--acu-highlight), var(--acu-text-sub));
                    border-radius: inherit; z-index: -1; opacity: 0; transition: opacity 0.3s ease; filter: blur(8px);
                }
                .acu-data-card:hover::before { opacity: 0.3; }

                @media (max-width: 768px) {
                    .acu-nav-btn {
                        padding: 8px 1px !important;
                        font-size: 11px !important;
                    } .acu-nav-btn i { font-size: 0.85em; }
                    .acu-nav-actions-area {
                         padding-top: 2px !important;
                         gap: 8px !important;
                         display: flex !important;
                         width: 100% !important;
                    }
                    .acu-action-btn {
                         width: auto !important;
                         flex: 1 1 0 !important;
                         height: 34px !important;
                         border-radius: 10px !important;
                         background: var(--acu-btn-bg);
                         margin: 0 !important;
                    }
                    .acu-nav-actions-area #acu-btn-toggle,
                    .acu-nav-actions-area #acu-btn-manual-config,
                    .acu-nav-actions-area #acu-btn-settings {
                         flex: 0 0 44px !important;
                    }
                    .acu-action-btn.acu-manual-btn {
                         flex: 0 1 auto !important;
                    }
                    .acu-option-panel {
                         grid-template-columns: 1fr !important;
                    }
                    .acu-opt-btn {
                         white-space: normal !important;
                         height: auto !important;
                    }
                }


                .acu-edit-dialog.acu-theme-aurora, .acu-edit-dialog.acu-theme-starship, .acu-edit-dialog.acu-theme-sunset, .acu-edit-dialog.acu-theme-sky {
                     background-image: none !important;
                }
                .acu-edit-dialog.acu-theme-aurora { background-color: #0f172a !important; }
                .acu-edit-dialog.acu-theme-aurora textarea, .acu-edit-dialog.acu-theme-aurora input:not([type="checkbox"]):not([type="radio"]):not([type="color"]) { background-color: #1e293b !important; }

                .acu-edit-dialog.acu-theme-dark { background-color: rgba(20, 20, 20, 0.98) !important; }
                .acu-edit-dialog.acu-theme-dark textarea, .acu-edit-dialog.acu-theme-dark input:not([type="checkbox"]):not([type="radio"]):not([type="color"]) { background-color: rgba(15, 15, 15, 0.95) !important; color: #f5f5f5 !important; border-color: #666 !important; }

                .acu-edit-dialog.acu-theme-starship { background-color: #0b0f19 !important; }
                .acu-edit-dialog.acu-theme-starship textarea, .acu-edit-dialog.acu-theme-starship input:not([type="checkbox"]):not([type="radio"]):not([type="color"]) { background-color: #1e293b !important; }

                .acu-edit-dialog.acu-theme-sunset { background-color: #fffbf0 !important; }
                .acu-edit-dialog.acu-theme-sunset textarea, .acu-edit-dialog.acu-theme-sunset input:not([type="checkbox"]):not([type="radio"]):not([type="color"]) { background-color: #ffffff !important; border-color: #fed7aa !important; }
                .acu-edit-dialog.acu-theme-sky { background-color: #f0f9ff !important; }
                .acu-edit-dialog.acu-theme-sky textarea, .acu-edit-dialog.acu-theme-sky input:not([type="checkbox"]):not([type="radio"]):not([type="color"]) { background-color: #ffffff !important; border-color: #bae6fd !important; }

                .acu-edit-dialog.acu-theme-neon textarea, .acu-edit-dialog.acu-theme-neon input:not([type="checkbox"]):not([type="radio"]):not([type="color"]) { background-color: #1a1a1a !important; border-color: #d946ef !important; color: #00ffcc !important; }

                .acu-theme-modern .acu-opt-btn { background: var(--acu-btn-bg) !important; }

                .acu-theme-dark .acu-data-card, .acu-theme-dark .acu-quick-view-card { background-color: rgba(30, 30, 30, 0.95) !important; color: #f5f5f5 !important; }
                .acu-theme-dark .acu-card-title, .acu-theme-dark .acu-card-value, .acu-theme-dark .acu-full-value { color: #f5f5f5 !important; }
                .acu-theme-dark .acu-cell-menu { background-color: rgba(25, 25, 25, 0.98) !important; color: #f5f5f5 !important; border-color: #666 !important; }

                .acu-full-value::-webkit-scrollbar,
                .acu-inline-item::-webkit-scrollbar,
                .acu-no-scrollbar::-webkit-scrollbar, .acu-data-card::-webkit-scrollbar {
                    display: none !important;
                    width: 0 !important;
                    height: 0 !important;
                    background: transparent !important;
                }

            .acu-embedded-dashboard-container .acu-dash-container { gap: 0 !important; padding: 0 !important; }
                .acu-embedded-dashboard-container .acu-dash-col { gap: 0 !important; }
                .acu-embedded-dashboard-container .acu-dash-card { border-radius: 0 !important; box-shadow: none !important; border: none !important; margin: 0 !important; } @media (max-width: 768px) { .acu-embedded-dashboard-container .acu-dash-container { overflow: visible !important; height: auto !important; } } /* 全局隐藏仪表盘卡槽滚动条 (嵌入+悬浮) */ .acu-dash-npc-grid::-webkit-scrollbar, .acu-dash-char-info::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; background: transparent !important; } .acu-dash-npc-grid, .acu-dash-char-info { scrollbar-width: none !important; -ms-overflow-style: none !important; } .acu-theme-aurora .acu-dash-card { background: rgba(30, 41, 59, 0.95) !important; } .acu-theme-starship .acu-dash-card { background: rgba(30, 27, 75, 0.95) !important; } .acu-theme-sky .acu-dash-card { background: rgba(240, 249, 255, 0.95) !important; }
            </style>
        `;
        $('head').append(styles);
    };

    const getTableData = (forceRefresh = false) => {
        if (!forceRefresh && cachedTableData) {
            return cachedTableData;
        }
        const api = getCore().getDB();
        const data = api && api.exportTableAsJson ? api.exportTableAsJson() : null;
        if (data) {
            cachedTableData = data;
        }
        return data;
    };

    const saveDataToDatabase = async (tableData, skipRender = false, commitDeletes = false, updateContext = null) => {
        if (isSaving) return false;
        if (tableData && typeof tableData === 'object') {
            if (!tableData.mate) {
                tableData.mate = { type: 'chatSheets', version: 1 };
            }
            if (!Object.keys(tableData).some(k => k.startsWith('sheet_'))) {
                if (tableData.content && tableData.name) {
                    const tempKey = tableData.uid || ('sheet_' + Math.random().toString(36).substr(2, 9));
                    const wrapper = { mate: { type: 'chatSheets', version: 1 } };
                    wrapper[tempKey] = tableData;
                    tableData = wrapper;
                }
            }
        }
        const { $ } = getCore();
        const $saveBtn = $('#acu-btn-save-global');
        let originalIcon = '';

        const executeCoreSave = async () => {
            isSaving = true;
            const api = getCore().getDB();
            let saveSuccessful = false;

            try {
                if (api && updateContext) {
                    let apiResult;
                    if (updateContext.type === 'cell_edit' && api.updateCell) {
                        apiResult = await api.updateCell(updateContext.tableName, updateContext.rowIndex + 1, updateContext.colIndex, updateContext.newValue);
                    } else if (updateContext.type === 'row_edit' && api.updateRow) {
                        apiResult = await api.updateRow(updateContext.tableName, updateContext.rowIndex + 1, updateContext.updateObj);
                    } else if (updateContext.type === 'row_delete' && api.deleteRow) {
                        apiResult = await api.deleteRow(updateContext.tableName, updateContext.rowIndex + 1);
                    }
                    if (apiResult !== false) {
                        saveSuccessful = true;
                    }
                }
            } catch (apiErr) {
                console.warn('[ACU-API] API 调用失败:', apiErr);
            }

            if (!saveSuccessful && api && api.importTableAsJson) {
                try {
                    saveSuccessful = await api.importTableAsJson(JSON.stringify(tableData));
                } catch (bulkErr) {
                    console.warn('[ACU-API] 全量保存异常:', bulkErr);
                }
            }

            return !!saveSuccessful;
        };

        try {
            if (!skipRender) {
                originalIcon = $saveBtn.html();
                $saveBtn.html('<i class="fa-solid fa-spinner fa-spin"></i>').prop('disabled', true);
            }

            const saveResult = await UpdateController.runSilently(executeCoreSave);
            if (saveResult === false) {
                throw new Error('保存失败');
            }

            cachedTableData = null;
            if (!skipRender) {
                if (window.toastr) window.toastr.success('保存成功！');
                // 手動修改不能覆蓋本輪填表快照（否則 generateDiffMap 算不出差異，這次填表的高亮會全部消失）。
                // 保留快照後由 renderInterface 重新計算 currentDiffMap，高亮自然延續。
                renderInterface(true);
            }
            return true;
        } catch (e) {
            console.error("Save failed:", e);
            if (!skipRender && window.toastr) window.toastr.error('保存失败');
            return false;
        } finally {
            isSaving = false;
            if (!skipRender && $saveBtn.length) {
                $saveBtn.html(originalIcon || '<i class="fa-solid fa-save"></i>').prop('disabled', false);
            }
        }
    };

    const processJsonData = (json) => {
        const tables = {};
        if (!json || typeof json !== 'object') return {};
        for (const sheetId in json) {
            if (json[sheetId]?.name) {
                 const sheet = json[sheetId];
                tables[sheet.name] = { key: sheetId, headers: sheet.content[0] || [], rows: sheet.content.slice(1) };
            }
        }
        return Object.keys(tables).length > 0 ? tables : null;
    };

    const showSettingsModal = () => {
        const { $ } = getCore();
        $('.acu-edit-overlay').remove();
        const config = getConfig();
        const rawData = getTableData();
        const allTableNames = rawData ? Object.keys(processJsonData(rawData)) : [];
        const reversedTables = getReverseOrderTables();
        const hiddenTables = getHiddenTables();

        const modalStyles = `
        <style>
            .acu-edit-overlay {
                position: fixed !important; top: 0; left: 0; right: 0; bottom: 0;
                background: rgba(0, 0, 0, 0.5) !important;
                backdrop-filter: blur(3px);
                z-index: 2147483647 !important;
                display: flex !important;
                align-items: center; justify-content: center;
                opacity: 0; animation: acuFadeIn 0.2s forwards;
            }
            .acu-edit-dialog {
                background: var(--acu-bg-panel) !important;
                color: var(--acu-text-main) !important;
                border: 1px solid var(--acu-border) !important;
                display: flex; flex-direction: column;
                box-shadow: 0 10px 50px rgba(0,0,0,0.3) !important;
                transition: background 0.3s, box-shadow 0.3s, opacity 0.3s, transform 0.3s;
                overflow: hidden;
            }
            @media (min-width: 769px) {
                .acu-edit-dialog {
                    width: 60% !important; max-width: 800px !important; min-width: 400px;
                    height: auto !important; max-height: 70vh !important;
                    border-radius: 16px !important;
                    margin: auto !important;
                }
            }
            @media (max-width: 768px) {
                .acu-edit-overlay {
                    display: block !important;
                    height: 100vh !important;
                    height: 100dvh !important;
                }
                .acu-edit-dialog {
                    position: absolute !important;
                    bottom: 0 !important;
                    left: 0 !important;
                    margin: 0 !important;
                    width: 100% !important;
                    max-width: 100% !important;
                    height: 70vh !important;
                    border-radius: 20px 20px 0 0 !important;
                    animation: acuSlideUp 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
                    transform-origin: bottom center;
                }
            }
            @keyframes acuFadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes acuSlideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
            .acu-control-row {
                display: flex; justify-content: space-between; align-items: center;
                padding: 12px 0;
                border-bottom: 1px dashed var(--acu-border);
            }
            .acu-control-row:last-child { border-bottom: none; }
            .acu-label-col { display: flex; flex-direction: column; gap: 4px; max-width: 60%; }
            .acu-label-main { font-size: 12px; font-weight: bold; color: var(--acu-text-main); }
            .acu-label-sub { font-size: 10px; color: var(--acu-text-sub); }
            .acu-input-col { width: 40%; display: flex; justify-content: flex-end; align-items: center; }
			.acu-switch {
				position: relative; display: inline-block; width: 40px; height: 20px;
                -webkit-tap-highlight-color: transparent;
			}
			.acu-switch input { opacity: 0; width: 0; height: 0; }
            .acu-slider-switch {
                position: absolute; cursor: pointer;
                top: 0; left: 0; right: 0; bottom: 0;
                background-color: var(--acu-border);
                transition: .4s; border-radius: 34px;
                border: 1px solid rgba(0,0,0,0.15);
                box-sizing: border-box;
            }
            .acu-slider-switch:before {
                position: absolute; content: "";
                height: 16px; width: 16px; left: 1px; bottom: 1px;
                background-color: white; transition: .4s; border-radius: 50%;
                box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            }
			input:checked + .acu-slider-switch { background-color: var(--acu-ui-color) !important; border: 1px solid var(--acu-ui-color) !important; opacity: 1 !important; }
			input:checked + .acu-slider-switch:before { transform: translateX(20px); background-color: #ffffff !important; box-shadow: 0 1px 3px rgba(0,0,0,0.3); }
            .acu-sub-setting {
                background: rgba(0,0,0,0.02);
                padding-left: 20px !important;
                display: none;
            }
            .acu-color-row {
                display: flex; gap: 8px; justify-content: flex-end; flex-wrap: nowrap;
            }
            .acu-color-circle {
                width: 22px; height: 22px; border-radius: 50%; cursor: pointer;
                border: 2px solid transparent; transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
                position: relative;
                flex-shrink: 0;
                -webkit-tap-highlight-color: transparent;
                outline: none;
            }
            .acu-color-circle:hover { transform: scale(1.15); }
            .acu-color-circle:active { transform: scale(0.9); }
            .acu-color-circle.selected {
                border-color: var(--acu-ui-color);
                box-shadow: 0 4px 12px rgba(0,0,0,0.2);
                transform: scale(1.25);
            }
            .acu-color-circle.selected::after {
                content: ''; position: absolute; top: 50%; left: 50%;
                width: 6px; height: 6px; background: var(--acu-ui-color);
                border-radius: 50%; transform: translate(-50%, -50%);
                opacity: 0.7;
            }
            .acu-nice-select {
                appearance: none !important; border: 1px solid var(--acu-border) !important; background-color: var(--acu-btn-bg) !important;
                color: var(--acu-text-main) !important; padding: 6px 24px 6px 10px !important; border-radius: 8px !important;
                font-size: 12px !important; text-align: center !important; font-weight: bold !important; outline: none !important; box-shadow: none !important;
                background-image: url("data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%23999%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E") !important;
                background-repeat: no-repeat !important; background-position: right 8px center !important; background-size: 10px !important;
                min-width: 100px !important;
            }
            .acu-nice-slider { width: 100% !important; height: 6px !important; background: var(--acu-text-sub) !important; opacity: 0.5; border-radius: 3px !important; outline: none !important; appearance: none !important; }
            .acu-nice-slider::-webkit-slider-thumb { appearance: none !important; width: 20px !important; height: 20px !important; background: var(--acu-text-main) !important; border: 2px solid var(--acu-highlight) !important; border-radius: 50% !important; cursor: pointer !important; box-shadow: 0 2px 5px rgba(0,0,0,0.2) !important; }
            .acu-settings-group { background: var(--acu-table-head); border-radius: 12px; padding: 0 15px; margin-bottom: 10px; border: 1px solid rgba(0,0,0,0.05); }
            .acu-edit-header { padding: 10px 20px; border-bottom: 1px solid var(--acu-border); display: flex; justify-content: space-between; align-items: center; background: rgba(0,0,0,0.02); }
            .acu-close-pill {
                background-color: var(--acu-ui-color) !important;
                color: var(--acu-menu-bg) !important;
                border: none !important;
                padding: 6px 20px;
                border-radius: 20px;
                font-weight: bold; font-size: 12px;
                cursor: pointer;
                box-shadow: 0 4px 10px var(--acu-highlight-bg);
                transition: transform 0.2s, filter 0.2s;
                display: inline-flex; align-items: center; justify-content: center;
            }
            .acu-close-pill:hover {
                filter: brightness(0.85);
                transform: scale(1.05);
            }
            .acu-btn-block {
                width: 100%;
                display: flex;
                justify-content: center;
                align-items: center;
                background: var(--acu-btn-bg);
                color: var(--acu-text-main);
                border: 1px solid var(--acu-border);
                border-radius: 8px;
                cursor: pointer;
                transition: background 0.2s;
                text-align: center;
            }
            .acu-btn-block:hover {
                background: var(--acu-btn-hover);
            }


            .acu-edit-overlay.acu-transparent-mode { background: transparent !important; backdrop-filter: none !important; }
            .acu-edit-overlay.acu-transparent-mode .acu-edit-dialog { background: transparent !important; box-shadow: none !important; border: none !important; }
            .acu-edit-overlay.acu-transparent-mode .acu-edit-dialog > *:not(.acu-settings-content) { opacity: 0; pointer-events: none; }
            .acu-edit-overlay.acu-transparent-mode .acu-settings-group { background: transparent !important; border: none !important; }
            .acu-edit-overlay.acu-transparent-mode .acu-control-row { opacity: 0; pointer-events: none; }
            .acu-edit-overlay.acu-transparent-mode .acu-settings-content > div:not(.acu-settings-group) { opacity: 0; pointer-events: none; }
            .acu-edit-overlay.acu-transparent-mode .acu-control-row.acu-active-control { opacity: 1; pointer-events: auto; background: var(--acu-bg-panel); border-radius: 8px; box-shadow: 0 4px 20px rgba(0,0,0,0.3); border: 1px solid var(--acu-border); }

            .acu-theme-aurora .acu-slider-switch { background-color: rgba(226, 232, 240, 0.2) !important; border-color: rgba(226, 232, 240, 0.2) !important; opacity: 1 !important; }
            .acu-theme-aurora input:checked + .acu-slider-switch { background-color: var(--acu-border) !important; border-color: var(--acu-border) !important; opacity: 1 !important; }


            .acu-edit-dialog ::-webkit-scrollbar { width: 6px; height: 6px; }
            .acu-edit-dialog ::-webkit-scrollbar-thumb { background-color: transparent; border-radius: 3px; transition: background-color 0.2s; }

            .acu-stepper { display: flex; align-items: center; border: 1px solid var(--acu-border); border-radius: 8px; background: var(--acu-btn-bg); overflow: hidden; width: 100%; box-shadow: 0 1px 2px rgba(0,0,0,0.05); }
            .acu-step-btn { background: transparent; border: none; color: var(--acu-text-main); width: 36px; height: 32px; flex: 0 0 36px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: background 0.2s; font-size: 14px; }
            .acu-step-btn:hover { background: var(--acu-btn-hover); color: var(--acu-highlight); }
            .acu-step-btn:active { background: var(--acu-btn-active-bg); color: var(--acu-btn-active-text); }
            .acu-step-val { flex: 1; text-align: center; font-weight: bold; font-size: 14px; color: var(--acu-text-main); user-select: none; border-left: 1px solid var(--acu-border); border-right: 1px solid var(--acu-border); height: 32px; display: flex; align-items: center; justify-content: center; background: var(--acu-input-bg); }
.acu-edit-dialog .acu-show-scroll::-webkit-scrollbar-thumb { background-color: var(--acu-text-sub); }

            .acu-custom-color-btn { width: 22px; height: 22px; border-radius: 50%; cursor: pointer; border: 2px solid transparent; transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1); position: relative; flex-shrink: 0; -webkit-tap-highlight-color: transparent; outline: none; box-sizing: content-box; overflow: hidden; }
            .acu-custom-color-btn:hover { transform: scale(1.15); }
            .acu-custom-color-btn:active { transform: scale(0.9); }
            .acu-custom-color-btn.selected { border-color: var(--acu-ui-color); box-shadow: 0 4px 12px rgba(0,0,0,0.2); transform: scale(1.25); }
            .acu-custom-color-btn.selected::after { content: ''; position: absolute; top: 50%; left: 50%; width: 6px; height: 6px; background: var(--acu-ui-color); border-radius: 50%; transform: translate(-50%, -50%); opacity: 0.7; pointer-events: none; z-index: 3; }
            .acu-custom-bg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; border-radius: 50%; z-index: 1; }
            .acu-custom-color-btn input[type="color"] { position: absolute; top: -10px; left: -10px; width: 200%; height: 200%; opacity: 0; cursor: pointer; z-index: 2; padding: 0; margin: 0; border: none; outline: none; }
            .acu-settings-content::-webkit-scrollbar { display: none !important; width: 0 !important; }
            .acu-section-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; background: var(--acu-btn-bg); border: 1px solid var(--acu-border); border-radius: 12px; margin-bottom: 8px; cursor: pointer; transition: all 0.2s; user-select: none; -webkit-tap-highlight-color: transparent; outline: none; }
            .acu-section-header:hover { background: var(--acu-btn-hover); transform: translateY(-1px); }
            .acu-section-header.active { background: var(--acu-table-head); border-radius: 12px 12px 0 0; border-bottom: 1px solid var(--acu-border); margin-bottom: 0; box-shadow: none; }
            .acu-section-header.active:hover { transform: none; }
            .acu-section-title { font-weight: bold; font-size: 13px; color: var(--acu-text-main); display: flex; align-items: center; gap: 10px; } .acu-section-title i { color: var(--acu-ui-color); }
            .acu-section-desc { font-size: 11px; color: var(--acu-text-sub); font-weight: normal; margin-left: 5px; display: none; } .acu-section-header.active .acu-section-desc { display: inline; }
            .acu-section-icon { color: var(--acu-text-sub); transition: transform 0.3s; font-size: 12px; }
            .acu-section-header.active .acu-section-icon { transform: rotate(90deg); }
            .acu-section-content { display: none; background: var(--acu-table-head); border: 1px solid var(--acu-border); border-top: none; border-radius: 0 0 12px 12px; padding: 0 15px 15px 15px; margin-bottom: 8px; }
            .acu-section-content .acu-settings-group { border: none !important; background: transparent !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; }

        </style>

        `;



        const dialog = $(`
            <div class="acu-edit-overlay">
                ${modalStyles}
                <div class="acu-edit-dialog acu-theme-${config.theme}">
                     <div class="acu-edit-header">
                        <span style="font-size:13px; font-weight:bold;">设置选项</span>
                        <button id="dlg-close" class="acu-close-pill">完成</button>
                     </div>
                    <div class="acu-settings-content" style="flex: 1; overflow-y: auto; padding: 20px;">

                        <div class="acu-section-header" data-target="sec-appearance"><div class="acu-section-title"><i class="fa-solid fa-palette"></i> 主题与外观</div><i class="fa-solid fa-chevron-right acu-section-icon"></i></div><div class="acu-section-content" id="sec-appearance"><div class="acu-settings-group">
                            <div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">背景主题</span></div>
                                <div class="acu-input-col">
                                    <select id="cfg-theme" class="acu-nice-select">
                                        ${THEMES.map(t => `<option value="${t.id}" ${t.id === config.theme ? 'selected' : ''}>${t.name}</option>`).join('')}
                                    </select>
                                </div>
                            </div>
                            <div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">数据库主题</span></div>
                                <div class="acu-input-col" style="gap:5px">
                                    <select id="cfg-db-theme" class="acu-nice-select">
                                        <option value="default" ${config.dbTheme === 'default' ? 'selected' : ''}>默认主题</option>
                                        ${THEMES.map(t => `<option value="${t.id}" ${t.id === config.dbTheme ? 'selected' : ''}>${t.name}</option>`).join('')}
                                    </select>
                                </div>
                            </div>


                            <div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">字体样式</span></div>
                                <div class="acu-input-col">
                                    <select id="cfg-font-family" class="acu-nice-select">
                                        ${FONTS.map(f => `<option value="${f.id}" ${f.id === config.fontFamily ? 'selected' : ''}>${f.name}</option>`).join('')}
                                    </select>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">字体大小</span></div>
                                <div class="acu-input-col">
                                    <div class="acu-stepper">
                                        <button class="acu-step-btn minus" data-key="fontSize" data-step="1" data-min="10" data-max="20"><i class="fa-solid fa-minus"></i></button>
                                        <div class="acu-step-val" id="val-fontSize">${config.fontSize}</div>
                                        <button class="acu-step-btn plus" data-key="fontSize" data-step="1" data-min="10" data-max="20"><i class="fa-solid fa-plus"></i></button>
                                    </div>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">卡片宽度</span></div>
                                <div class="acu-input-col">
                                    <div class="acu-stepper">
                                        <button class="acu-step-btn minus" data-key="cardWidth" data-step="10" data-min="220" data-max="500"><i class="fa-solid fa-minus"></i></button>
                                        <div class="acu-step-val" id="val-cardWidth">${config.cardWidth}</div>
                                        <button class="acu-step-btn plus" data-key="cardWidth" data-step="10" data-min="220" data-max="500"><i class="fa-solid fa-plus"></i></button>
                                    </div>
                                </div>
                            </div>


                        <div class="acu-control-row" style="border-bottom:none; ${config.highlightNew ? 'padding-bottom:5px' : ''}">
                                <div class="acu-label-col">
                                    <span class="acu-label-main">新增内容高亮 <span id="hint-new" style="font-size:11px;color:var(--acu-text-sub);font-weight:normal;margin-left:5px;display:${config.highlightNew ? 'inline' : 'none'}">下方选择高亮颜色</span></span>
                                </div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-new" ${config.highlightNew ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div><div class="acu-control-row" id="row-highlight-color" style="display:${config.highlightNew ? 'flex' : 'none'}; border-top:none; border-bottom:none; padding-top:8px;">
                                  <div style="width:100%">
                                      <div class="acu-color-row" id="cfg-color-opts" style="justify-content: flex-start; align-items: center;">
                                        ${Object.keys(HIGHLIGHT_COLORS).map(k => `<div class="acu-color-circle ${config.highlightColor === k ? 'selected' : ''}" data-val="${k}" data-type="highlight" title="${HIGHLIGHT_COLORS[k].name}" style="background-color:${HIGHLIGHT_COLORS[k].main}"></div>`).join('')}
                                      <div style="width:1px;height:20px;background:var(--acu-border);margin:0 8px;"></div>
                                      <div class="acu-custom-color-btn ${(config.highlightColor && !HIGHLIGHT_COLORS[config.highlightColor] && String(config.highlightColor).startsWith('#')) ? 'selected' : ''}" title="自定义颜色">
                                          <div class="acu-custom-bg" style="background:${(config.highlightColor && !HIGHLIGHT_COLORS[config.highlightColor] && String(config.highlightColor).startsWith('#')) ? config.highlightColor : 'conic-gradient(red, orange, yellow, green, blue, indigo, violet, red)'}"></div>
                                          <input type="color" id="cfg-highlight-custom" value="${(config.highlightColor && String(config.highlightColor).startsWith('#')) ? config.highlightColor : '#d35400'}">
                                      </div>
                                      </div>
                                </div>
                            </div><div class="acu-nav-separator"></div><div class="acu-control-row" style="${config.customTitleColor ? 'border-bottom:none; padding-bottom:5px' : ''}">
                                <div class="acu-label-col">
                                    <span class="acu-label-main">标题颜色自定义 <span id="hint-title" style="font-size:11px;color:var(--acu-text-sub);font-weight:normal;margin-left:5px;display:${config.customTitleColor ? 'inline' : 'none'}">下方选择标题颜色</span></span>
                                </div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-custom-title" ${config.customTitleColor ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div><div class="acu-control-row" id="row-title-color" style="display:${config.customTitleColor ? 'flex' : 'none'}; border-top:none; padding-top:8px;">
                                  <div style="width:100%">
                                      <div class="acu-color-row" id="cfg-title-color-opts" style="justify-content: flex-start; align-items: center;">
                                        ${Object.keys(HIGHLIGHT_COLORS).map(k => `<div class="acu-color-circle ${config.titleColor === k ? 'selected' : ''}" data-val="${k}" data-type="title" title="${HIGHLIGHT_COLORS[k].name}" style="background-color:${HIGHLIGHT_COLORS[k].main}"></div>`).join('')}
                                      <div style="width:1px;height:20px;background:var(--acu-border);margin:0 8px;"></div>
                                      <div class="acu-custom-color-btn ${(config.titleColor && !HIGHLIGHT_COLORS[config.titleColor] && String(config.titleColor).startsWith('#')) ? 'selected' : ''}" title="自定义颜色">
                                          <div class="acu-custom-bg" style="background:${(config.titleColor && !HIGHLIGHT_COLORS[config.titleColor] && String(config.titleColor).startsWith('#')) ? config.titleColor : 'conic-gradient(red, orange, yellow, green, blue, indigo, violet, red)'}"></div>
                                          <input type="color" id="cfg-title-custom" value="${(config.titleColor && String(config.titleColor).startsWith('#')) ? config.titleColor : '#d35400'}">
                                      </div>
                                      </div>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col" style="flex-direction:row;align-items:center;gap:8px"><span class="acu-label-main">长文本折叠</span><span class="acu-label-sub" style="font-weight:normal;margin-top:2px">限制卡片内文本高度</span></div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-limit-height" ${config.limitLongText !== false ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div></div></div><div class="acu-section-header" data-target="sec-layout"><div class="acu-section-title"><i class="fa-solid fa-layer-group"></i> 布局与样式</div><i class="fa-solid fa-chevron-right acu-section-icon"></i></div><div class="acu-section-content" id="sec-layout"><div class="acu-settings-group"><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">页面布局</span></div>
                                <div class="acu-input-col">
                                    <select id="cfg-layout" class="acu-nice-select">
                                       <option value="vertical" ${config.layout === 'vertical' ? 'selected' : ''}>竖向布局</option>
                                        <option value="horizontal" ${config.layout === 'horizontal' ? 'selected' : ''}>横向布局</option>
                                    </select>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">前端位置</span></div>
                                <div class="acu-input-col">
                                    <select id="cfg-frontend-pos" class="acu-nice-select">
                                        <option value="bottom" ${config.frontendPosition === 'bottom' ? 'selected' : ''}>上下文底部</option>
                                        <option value="message" ${config.frontendPosition === 'message' ? 'selected' : ''}>最新消息内</option>
                                    </select>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">底部按钮列数</span></div>
                                 <div class="acu-input-col">
                                     <select id="cfg-grid-cols" class="acu-nice-select">
                                        <option value="0" ${!config.gridColumns ? 'selected' : ''}>自动</option>
                                        <option value="2" ${config.gridColumns == 2 ? 'selected' : ''}>2 列</option>
                                        <option value="3" ${config.gridColumns == 3 ? 'selected' : ''}>3 列</option>
                                        <option value="4" ${config.gridColumns == 4 ? 'selected' : ''}>4 列</option>
                                    </select>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">收起样式</span></div>
                                <div class="acu-input-col" style="gap:5px">
                                    <select id="cfg-collapse-pos" class="acu-nice-select" style="display:${config.collapseStyle === 'pill' ? 'block' : 'none'}; width:auto; min-width:80px;">
                                        <option value="left" ${config.collapsePosition === 'left' ? 'selected' : ''}>左侧</option>
                                        <option value="center" ${config.collapsePosition === 'center' ? 'selected' : ''}>居中</option>
                                        <option value="right" ${config.collapsePosition === 'right' ? 'selected' : ''}>右侧</option>
                                    </select>
                                    <select id="cfg-collapse-style" class="acu-nice-select">
                                        <option value="bar" ${config.collapseStyle === 'bar' ? 'selected' : ''}>全宽窄条</option>
                                        <option value="pill" ${config.collapseStyle === 'pill' ? 'selected' : ''}>胶囊按钮</option>
                                    </select>
                                </div>
                            </div><div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">每页卡片数</span></div>
                                <div class="acu-input-col">
                                    <div class="acu-stepper">
                                        <button class="acu-step-btn minus" data-key="itemsPerPage" data-step="5" data-min="5" data-max="100"><i class="fa-solid fa-minus"></i></button>
                                        <div class="acu-step-val" id="val-itemsPerPage">${config.itemsPerPage || 20}</div>
                                        <button class="acu-step-btn plus" data-key="itemsPerPage" data-step="5" data-min="5" data-max="100"><i class="fa-solid fa-plus"></i></button>
                                    </div>
                                </div>
                            </div></div></div><div class="acu-section-header" data-target="sec-actions"><div class="acu-section-title"><i class="fa-solid fa-list-check"></i> 选项面板 ${!allTableNames.some(n => n.includes('选项')) ? '<span class="acu-section-desc" style="color:#e74c3c !important;">未检测到选项表</span>' : ''}</div><i class="fa-solid fa-chevron-right acu-section-icon"></i></div><div class="acu-section-content" id="sec-actions"><div class="acu-settings-group">
<div class="acu-control-row" >
                                <div class="acu-label-col"><span class="acu-label-main">选项面板开关</span></div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-show-option" ${config.showOptionPanel !== false ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div>
<div class="acu-control-row" id="row-auto-send" >
                                <div class="acu-label-col"><span class="acu-label-main">点击选项直接发送</span></div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-auto-send" ${config.clickOptionToAutoSend ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div>
<!-- 选项字体大小 -->
                            <div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">选项字体大小</span></div>
                                <div class="acu-input-col">
                                    <div class="acu-stepper">
                                        <button class="acu-step-btn minus" data-key="optionFontSize" data-step="1" data-min="10" data-max="20"><i class="fa-solid fa-minus"></i></button>
                                        <div class="acu-step-val" id="val-optionFontSize">${config.optionFontSize || 13}</div>
                                        <button class="acu-step-btn plus" data-key="optionFontSize" data-step="1" data-min="10" data-max="20"><i class="fa-solid fa-plus"></i></button>
                                    </div>
                                </div>
                            </div>
</div></div><div class="acu-section-header" data-target="sec-dashboard"><div class="acu-section-title"><i class="fa-solid fa-tachometer-alt"></i> 仪表盘</div><i class="fa-solid fa-chevron-right acu-section-icon"></i></div><div class="acu-section-content" id="sec-dashboard"><div class="acu-settings-group">
<div class="acu-control-row" >
                                <div class="acu-label-col"><span class="acu-label-main">仪表盘开关</span></div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-show-dash" ${config.showDashboard !== false ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div>
<div class="acu-control-row" id="row-dash-pos" >
                                <div class="acu-label-col"><span class="acu-label-main">仪表盘位置</span></div>
                                <div class="acu-input-col">
                                    <select id="cfg-dash-pos" class="acu-nice-select">
                                        <option value="embedded" ${config.dashboardPosition === 'embedded' ? 'selected' : ''}>最新消息内</option>
                                        <option value="panel" ${config.dashboardPosition === 'panel' ? 'selected' : ''}>导航悬浮窗</option>
                                    </select>
                                </div>
                            </div>
<div class="acu-control-row" id="row-dash-default-expand">
                                <div class="acu-label-col"><span class="acu-label-main">默认展开仪表盘</span></div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-dash-default-expand" ${config.dashboardDefaultExpanded ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div>
<div class="acu-control-row" id="row-dash-highlight">
                                <div class="acu-label-col"><span class="acu-label-main">变更高亮</span></div>
                                <div class="acu-input-col">
                                    <label class="acu-switch">
                                        <input type="checkbox" id="cfg-dash-highlight" ${config.dashboardHighlightChanges !== false ? 'checked' : ''}>
                                        <span class="acu-slider-switch"></span>
                                    </label>
                                </div>
                            </div>
                            <div class="acu-control-row">
                                <div class="acu-label-col"><span class="acu-label-main">仪表盘字体大小</span></div>
                                <div class="acu-input-col">
                                    <div class="acu-stepper">
                                        <button class="acu-step-btn minus" data-key="dashboardFontSize" data-step="1" data-min="10" data-max="20"><i class="fa-solid fa-minus"></i></button>
                                        <div class="acu-step-val" id="val-dashboardFontSize">${config.dashboardFontSize || 13}</div>
                                        <button class="acu-step-btn plus" data-key="dashboardFontSize" data-step="1" data-min="10" data-max="20"><i class="fa-solid fa-plus"></i></button>
                                    </div>
                                </div>
                            </div>
</div></div><div class="acu-section-header" data-target="sec-table-mgmt"><div class="acu-section-title"><i class="fa-solid fa-table"></i> 表格管理</div><i class="fa-solid fa-chevron-right acu-section-icon"></i></div><div class="acu-section-content" id="sec-table-mgmt"><div class="acu-settings-group">
${allTableNames.map(tName => {
    const isHidden = hiddenTables.includes(tName);
    const isReversed = reversedTables.includes(tName);
    return `
        <div class="acu-control-row">
            <div class="acu-label-col">
                <span class="acu-label-main">${tName}</span>
            </div>
            <div class="acu-input-col" style="display:flex; gap:10px; align-items:center;">
                <label style="display:flex; align-items:center; gap:5px; cursor:pointer;">
                    <input type="checkbox" class="acu-reverse-check" value="${tName}" ${isReversed ? 'checked' : ''} style="cursor:pointer;">
                    <span style="font-size:12px; color:var(--acu-text-sub);">倒序</span>
                </label>
                <i class="fa-solid ${isHidden ? 'fa-eye-slash' : 'fa-eye'} acu-visibility-toggle" data-table="${tName}" style="cursor:pointer; color:var(--acu-text-sub); font-size:16px;" title="${isHidden ? '显示' : '隐藏'}表格"></i>
            </div>
        </div>
    `;
}).join('')}
</div></div><div style="display:flex; gap:10px; margin: 10px 0;">
                            <button class="acu-btn-block" id="btn-enter-sort" style="margin:0; flex:1; justify-content:center; font-weight:bold; padding:12px;">进入表格排序模式</button>
                        </div>

                    </div>
                </div>
            </div>
        `);
        $('body').append(dialog); bindScrollFade(dialog.find('.acu-settings-content, .acu-dash-npc-grid'));
        dialog.find('.acu-section-header').on('click', function() {
            const $this = $(this);
            const $target = dialog.find('#' + $this.data('target'));
            const isOpen = $this.hasClass('active');
            dialog.find('.acu-section-header.active').not(this).removeClass('active');
            dialog.find('.acu-section-content:visible').not($target).slideUp(200);
            if (isOpen) { $this.removeClass('active'); $target.slideUp(200); }
            else { $this.addClass('active'); $target.slideDown(200); }
        });

        dialog.find('#cfg-theme').on('change', function() {
              const newTheme = $(this).val();
            const allThemes = THEMES.map(t => 'acu-theme-' + t.id).join(' ');
            dialog.find('.acu-edit-dialog').removeClass(allThemes).addClass('acu-theme-' + newTheme);
            saveConfig({ theme: newTheme });
        });
        dialog.find('#cfg-layout').on('change', function() { saveConfig({ layout: $(this).val() }); renderInterface(false); });
        dialog.find('#cfg-frontend-pos').on('change', function() { saveConfig({ frontendPosition: $(this).val() }); renderInterface(false); });
        dialog.find('#cfg-font-family').on('change', function() { saveConfig({ fontFamily: $(this).val() }); });

        dialog.find('#cfg-highlight-custom').on('input change', function() {
            const hex = $(this).val();
            dialog.find('#cfg-color-opts .acu-color-circle').removeClass('selected');
            const $btn = $(this).closest('.acu-custom-color-btn');
            $btn.addClass('selected').find('.acu-custom-bg').css('background', hex);
            saveConfig({ highlightColor: hex });
        });
        dialog.find('#cfg-title-custom').on('input change', function() {
            const hex = $(this).val();
            dialog.find('#cfg-title-color-opts .acu-color-circle').removeClass('selected');
            const $btn = $(this).closest('.acu-custom-color-btn');
            $btn.addClass('selected').find('.acu-custom-bg').css('background', hex);
            saveConfig({ titleColor: hex });
        });
        dialog.find('.acu-color-circle').on('click', function() {
            const type = $(this).data('type');
            $(this).siblings().removeClass('selected'); $(this).addClass('selected');
            $(this).parent().find('.acu-custom-color-btn').removeClass('selected').find('.acu-custom-bg').css('background', 'conic-gradient(red, orange, yellow, green, blue, indigo, violet, red)');
            if (type === 'highlight') {
                 saveConfig({ highlightColor: $(this).data('val') });
            } else if (type === 'title') {
                 saveConfig({ titleColor: $(this).data('val') });
            }
        });




        dialog.find('.acu-step-btn').on('click', function() {
            const $btn = $(this);
            const key = $btn.data('key');
            const step = parseInt($btn.data('step'));
            const min = parseInt($btn.data('min'));
            const max = parseInt($btn.data('max'));
            const isPlus = $btn.hasClass('plus');
            const $disp = dialog.find('#val-' + key);

            let val = parseInt($disp.text());
            if (isNaN(val)) val = min;

            if (isPlus) val += step; else val -= step;

            if (val < min) val = min;
            if (val > max) val = max;

            $disp.text(val);

            const cfg = {};
            cfg[key] = val;
            saveConfig(cfg);

            if (key === 'itemsPerPage') renderInterface(false);
        });

        dialog.find('#cfg-show-dash').on('change', function() {
            const checked = $(this).is(':checked');
            saveConfig({ showDashboard: checked });
            renderInterface(false);
        });
        dialog.find('#cfg-dash-pos').on('change', function() { saveConfig({ dashboardPosition: $(this).val() }); renderInterface(false); });
        dialog.find('#cfg-dash-default-expand').on('change', function() {
            saveConfig({ dashboardDefaultExpanded: $(this).is(':checked') });
            $('.acu-embedded-dashboard-container').remove();
            renderInterface(false);
        });
        dialog.find('#cfg-dash-highlight').on('change', function() {
            const checked = $(this).is(':checked');
            if (checked) lastAnnouncedDiff = '';
            saveConfig({ dashboardHighlightChanges: checked });
            renderInterface(false);
        });
        dialog.find('#cfg-show-option').on('change', function() {
            const checked = $(this).is(':checked');
            saveConfig({ showOptionPanel: checked });
            renderInterface(false);
        });
        dialog.find('#cfg-auto-send').on('change', function() { saveConfig({ clickOptionToAutoSend: $(this).is(':checked') }); });
        dialog.find('#cfg-new').on('change', function() {
            const checked = $(this).is(':checked');
            saveConfig({ highlightNew: checked });
            const $row = dialog.find('#row-highlight-color');
            const $hint = dialog.find('#hint-new');
            const $parent = $(this).closest('.acu-control-row');
            if(checked) {
                $row.slideDown(200).css('display', 'flex');
                $hint.fadeIn(200).css('display', 'inline');
                $parent.css({'border-bottom': 'none', 'padding-bottom': '5px'});
            } else {
                $row.slideUp(200);
                $hint.fadeOut(200);
                $parent.css({'border-bottom': 'none', 'padding-bottom': '12px'});
            }
            renderInterface(false);
        });
        dialog.find('#cfg-grid-cols').on('change', function () { saveConfig({ gridColumns: parseInt($(this).val()) }); renderInterface(false); });

        dialog.find('#cfg-collapse-style').on('change', function() {
            const val = $(this).val();
            saveConfig({ collapseStyle: val });
            const $posSelect = dialog.find('#cfg-collapse-pos');
            if (val === 'pill') {
                $posSelect.fadeIn(200);
            } else {
                $posSelect.fadeOut(200);
            }
            renderInterface(false);
        });
        dialog.find('#cfg-collapse-pos').on('change', function() { saveConfig({ collapsePosition: $(this).val() }); renderInterface(false); });

        dialog.find('#cfg-limit-height').on('change', function() { saveConfig({ limitLongText: $(this).is(':checked') }); renderInterface(false); });
        dialog.find('#cfg-custom-title').on('change', function() {
            const checked = $(this).is(':checked');
            saveConfig({ customTitleColor: checked });
            const $row = dialog.find('#row-title-color');
            const $hint = dialog.find('#hint-title');
            const $parent = $(this).closest('.acu-control-row');
            if(checked) {
                $row.slideDown(200).css('display', 'flex');
                $hint.fadeIn(200).css('display', 'inline');
                $parent.css({'border-bottom': 'none', 'padding-bottom': '5px'});
            } else {
                $row.slideUp(200);
                $hint.fadeOut(200);
                $parent.css({'border-bottom': '', 'padding-bottom': '12px'});
            }
        });

        dialog.find('#cfg-db-theme').on('change', function() {
            const val = $(this).val();
            saveConfig({ dbTheme: val });
        });

        dialog.find('.acu-reverse-check').on('change', function() {
            const tName = $(this).val();
            const checked = $(this).is(':checked');
            let currentList = getReverseOrderTables();
            if (checked) { if (!currentList.includes(tName)) currentList.push(tName); }
            else { currentList = currentList.filter(n => n !== tName); }
            saveReverseOrderTables(currentList);
            const activeTab = getActiveTabState();
            if (activeTab === tName) renderInterface(false);
        });
        dialog.find('.acu-visibility-toggle').on('click', function() {
            const tName = $(this).data('table');
            let currentList = getHiddenTables();
            if (currentList.includes(tName)) {
                currentList = currentList.filter(n => n !== tName);
                $(this).removeClass('fa-eye-slash').addClass('fa-eye');
            } else {
                currentList.push(tName);
                $(this).removeClass('fa-eye').addClass('fa-eye-slash');
            }
            saveHiddenTables(currentList);
            renderInterface(false);
        });
        dialog.find('.col-toggle').change(function() {
            const col = $(this).data('col');
            config.visibleColumns[col] = $(this).is(':checked');
            saveConfig();
            renderInterface(false);
        });
        dialog.find('#btn-enter-sort').click(() => { dialog.remove(); toggleOrderEditMode(); });
        dialog.find('#dlg-close').click(() => { dialog.remove(); renderInterface(false); });
        dialog.on('click', function(e) { if ($(e.target).hasClass('acu-edit-overlay')) dialog.remove(); });
    };


    const getLatestAiMessageBlock = ($) => {
        const $allMes = $('#chat .mes');
        const $aiMes = $allMes.filter(function() {
            const $this = $(this);
            if ($this.attr('is_user') === 'true' || $this.attr('is_system') === 'true' || $this.hasClass('sys_mes')) return false;
            if ($this.find('.name_text').text().trim() === 'System') return false;
            if ($this.css('display') === 'none') return false;
            return true;
        });
        if ($aiMes.length === 0) return $();
        const $targetMes = $aiMes.last();
        const $targetBlock = $targetMes.find('.mes_block');
        return $targetBlock.length ? $targetBlock : $targetMes;
    };

    const injectEmbeddedDashboard = (htmlContent, themeClass, cssVars) => {
        const { $ } = getCore();
        if (!htmlContent) {
            lastEmbeddedDashPayload = null;
            $('.acu-embedded-dashboard-container').remove();
            return;
        }
        lastEmbeddedDashPayload = { htmlContent, themeClass, cssVars };

        const $target = getLatestAiMessageBlock($);
        if ($target && $target.length) {
            const $existing = $('.acu-embedded-dashboard-container');
            let shouldUpdate = false;
            // 检查是否存在且在正确的位置
            if ($existing.length && $existing.parent()[0] === $target[0]) {
                shouldUpdate = true;
            } else {
                $existing.remove();
            }

            if (shouldUpdate) {
                // 原地更新，避免滚动条跳动
                const $container = $('.acu-embedded-dashboard-container');
                $container.removeClass().addClass(`acu-embedded-dashboard-container ${themeClass}`);
                // 保留基本样式并更新变量
                $container.attr('style', 'margin-top: 6px; width: 100%; clear: both; ' + cssVars);

                const $wrapper = $container.find('.acu-dash-content-wrapper');
                $wrapper.html(htmlContent);

                // 处理编辑模式下的状态同步
                const $editBtn = $container.find('#acu-btn-dash-edit-emb');
                const $editIcon = $editBtn.find('i');
                const $header = $container.find('.acu-dash-ctrl-bar');

                if (isDashEditing) {
                    // 编辑模式强制展开
                    if ($wrapper.css('height') === '0px' || $wrapper.css('opacity') === '0') {
                        $wrapper.css({ 'height': (window.innerWidth <= 768 ? 'auto' : '500px'), 'opacity': '1', 'padding': '0' });
                        $header.css({ 'border-radius': '12px 12px 0 0', 'margin-bottom': '-1px' });
                    }
                    $editBtn.css('display', 'inline-flex');
                    $editIcon.removeClass('fa-edit').addClass('fa-check').css('color', 'var(--acu-highlight)');
                } else {
                    $editIcon.removeClass('fa-check').addClass('fa-edit').css('color', '');
                    // 非编辑模式下，根据折叠状态显示/隐藏编辑按钮
                    if ($wrapper.css('height') === '0px' || $wrapper.css('opacity') === '0') {
                        $editBtn.hide();
                    } else {
                        $editBtn.css('display', 'inline-flex');
                    }
                }
                applyEmbeddedChangeHint($container);
            } else {
                // 首次创建或位置变更：编辑模式强制展开，否则按「默认展开」配置
                let isCollapsed = !getConfig().dashboardDefaultExpanded;
                if (isDashEditing) isCollapsed = false;

                const $container = $('<div class="acu-embedded-dashboard-container" style="margin-top: 6px; width: 100%; clear: both;"></div>');
                $container.addClass(themeClass).attr('style', $container.attr('style') + '; ' + cssVars);

                const headerHtml = `
                    <div class="acu-dash-ctrl-bar" style="
                        display: flex; justify-content: space-between; align-items: center;
                        padding: 10px 12px;
                        background: var(--acu-bg-nav);
                        border: 1px solid var(--acu-border);
                        border-radius: ${isCollapsed ? '12px' : '12px 12px 0 0'};
                        cursor: pointer;
                        user-select: none;
                        transition: all 0.2s;
                        margin-bottom: ${isCollapsed ? '0' : '-1px'};
                        position: relative; z-index: 2;
                        backdrop-filter: blur(5px);
                        -webkit-tap-highlight-color: transparent;
                    ">
                        <div style="display:flex; align-items:center; gap:8px;">
                             <i class="fa-solid fa-tachometer-alt" style="color:var(--acu-highlight);"></i>
                             <span class="acu-dash-ctrl-title" style="font-weight: bold; color: var(--acu-title-color); font-size: 13px;">仪表盘</span>
                             <span class="acu-dash-version" style="font-size: 11px; color: var(--acu-text-sub); opacity: 0.7; font-weight: normal;">${ACU_UI_VERSION}</span>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <button id="acu-btn-dash-edit-emb" title="编辑布局" style="background:transparent; border:none; color:var(--acu-text-sub); cursor:pointer; padding:0 4px; height:16px; display:${isCollapsed ? 'none' : 'inline-flex'}; align-items:center;"><i class="fa-solid ${isDashEditing ? 'fa-check' : 'fa-edit'}" style="${isDashEditing ? 'color:var(--acu-highlight)' : ''}"></i></button>
                        </div>
                    </div>
                `;

                // 展开时允许纵向滚动：内容超出 500px 时不再被裁切
                const contentStyle = isCollapsed ? 'height: 0; opacity: 0; padding: 0; overflow: hidden;' : (window.innerWidth <= 768 ? 'height: auto; opacity: 1; padding: 0; overflow-x: hidden; overflow-y: auto;' : 'height: 500px; opacity: 1; padding: 0; overflow-x: hidden; overflow-y: auto;');
                const contentWrapperHtml = `
                    <div class="acu-dash-content-wrapper" style="
                        overflow-x: hidden;
                        overflow-y: auto;
                        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
                        background: var(--acu-bg-nav);
                        border: 1px solid var(--acu-border);
                        border-top: none;
                        border-radius: 0 0 12px 12px;
                        backdrop-filter: blur(5px);
                        ${contentStyle}
                    ">
                        ${htmlContent}
                    </div>
                `;

                $container.append(headerHtml);
                $container.append(contentWrapperHtml);

                const $header = $container.find('.acu-dash-ctrl-bar');
                const $wrapper = $container.find('.acu-dash-content-wrapper');

                $header.on('click', function(e) {
                    if ($(e.target).closest('button').length) return;
                    e.stopPropagation();

                    const currentOpacity = $wrapper.css('opacity');
                    const isCurrentlyCollapsed = (currentOpacity === '0' || $wrapper.css('height') === '0px');

                    if (isCurrentlyCollapsed) {
                        $wrapper.css({ 'height': (window.innerWidth <= 768 ? 'auto' : '500px'), 'opacity': '1', 'padding': '0' });
                        $header.css({ 'border-radius': '12px 12px 0 0', 'margin-bottom': '-1px' });
                        $container.find('#acu-btn-dash-edit-emb').css('display', 'inline-flex');
                    } else {
                        $wrapper.css({ 'height': '0', 'opacity': '0', 'padding': '0' });
                        $header.css({ 'border-radius': '12px', 'margin-bottom': '0' });
                        $container.find('#acu-btn-dash-edit-emb').hide();
                    }
                });

                applyEmbeddedChangeHint($container);

                const $opts = $target.find('.acu-embedded-options-container');
                if ($opts.length) { $opts.before($container); } else { $target.append($container); }
            }
        }
    };


    const injectIndependentOptions = (htmlContent, themeClass, cssVars) => {
        const { $ } = getCore();
        if (!htmlContent) {
            lastEmbeddedOptPayload = null;
            $('.acu-embedded-options-container').remove();
            return;
        }
        lastEmbeddedOptPayload = { htmlContent, themeClass, cssVars };

        const $target = getLatestAiMessageBlock($);
        if ($target && $target.length) {
            const $existing = $('.acu-embedded-options-container');
            let shouldUpdate = false;
            if ($existing.length && $existing.parent()[0] === $target[0]) {
                shouldUpdate = true;
            } else {
                $existing.remove();
            }

            if (shouldUpdate) {
                const $container = $('.acu-embedded-options-container');
                $container.removeClass().addClass(`acu-embedded-options-container ${themeClass}`);
                $container.attr('style', 'margin-top: 6px; width: 100%; clear: both; ' + cssVars);

                const $panel = $container.find('.acu-option-panel');
                $panel.html(htmlContent);
            } else {
                const STORAGE_KEY_OPT_COLLAPSE = 'acu_opt_collapse_state';
                const isCollapsed = localStorage.getItem(STORAGE_KEY_OPT_COLLAPSE) === 'true';

                const $container = $('<div class="acu-embedded-options-container" style="margin-top: 6px; width: 100%; clear: both;"></div>');
                $container.addClass(themeClass).attr('style', $container.attr('style') + '; ' + cssVars);

                const headerHtml = `
                    <div class="acu-opt-ctrl-bar" style="
                        display: flex; justify-content: center; align-items: center;
                        padding: 10px 12px;
                        background: var(--acu-bg-nav);
                        border: 1px solid var(--acu-border);
                        border-radius: ${isCollapsed ? '12px' : '12px 12px 0 0'};
                        cursor: pointer;
                        user-select: none;
                        transition: all 0.2s;
                        margin-bottom: ${isCollapsed ? '0' : '-1px'};
                        position: relative; z-index: 2;
                        backdrop-filter: blur(5px);
                        -webkit-tap-highlight-color: transparent;
                    ">
                        <span style="font-weight: bold; color: var(--acu-title-color); font-size: 13px;">行动选项</span>
                    </div>
                `;

                const contentStyle = isCollapsed ? 'max-height: 0; opacity: 0; padding: 0;' : 'max-height: 1000px; opacity: 1; padding: 8px;';
                const contentWrapperHtml = `
                    <div class="acu-opt-content-wrapper" style="
                        overflow: hidden;
                        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
                        background: var(--acu-bg-nav);
                        border: 1px solid var(--acu-border);
                        border-top: none;
                        border-radius: 0 0 12px 12px;
                        backdrop-filter: blur(5px);
                        ${contentStyle}
                    ">
                        <div class="acu-option-panel" style="display: grid; padding: 0; border: none; background: transparent; box-shadow: none; margin: 0;">
                            ${htmlContent}
                        </div>
                    </div>
                `;

                $container.append(headerHtml);
                $container.append(contentWrapperHtml);

                const $header = $container.find('.acu-opt-ctrl-bar');
                const $wrapper = $container.find('.acu-opt-content-wrapper');

                $header.on('click', function(e) {
                    e.stopPropagation();
                    const currentIsCollapsed = localStorage.getItem(STORAGE_KEY_OPT_COLLAPSE) === 'true';

                    if (currentIsCollapsed) {
                        $wrapper.css({ 'max-height': '1000px', 'opacity': '1', 'padding': '8px' });
                        $header.css({ 'border-radius': '12px 12px 0 0', 'margin-bottom': '-1px' });
                        localStorage.setItem(STORAGE_KEY_OPT_COLLAPSE, 'false');
                    } else {
                        $wrapper.css({ 'max-height': '0', 'opacity': '0', 'padding': '0' });
                        $header.css({ 'border-radius': '12px', 'margin-bottom': '0' });
                        localStorage.setItem(STORAGE_KEY_OPT_COLLAPSE, 'true');
                    }
                });

                $target.append($container);
            }
        }
    };

    /* ===== 可配置「手动更新」按钮（每按钮独立：合并条数 / 最近层数 / 表格范围） ===== */
    const uiHint = (msg, type) => {
        const t = type || 'info';
        const tryToastr = (w) => {
            try { if (w && w.toastr && typeof w.toastr[t] === 'function') { w.toastr[t](msg); return true; } } catch (e) { /* ignore */ }
            return false;
        };
        let wins = [];
        try { if (typeof resolveAcuHostWindows === 'function') wins = resolveAcuHostWindows() || []; } catch (e) { /* ignore */ }
        if (!wins.length) { try { wins = [window.parent || window]; } catch (e) { wins = [window]; } }
        if (wins.indexOf(window) === -1) wins.push(window);
        // 由最外層（實際顯示 UI 的宿主文件）往內找，確保提示真的看得見
        for (let i = wins.length - 1; i >= 0; i--) { if (tryToastr(wins[i])) return; }
        // 最後手段：在最外層文件插入短暫橫幅
        try {
            const hostWin = wins[wins.length - 1] || window;
            const doc = hostWin.document;
            const bar = doc.createElement('div');
            bar.textContent = msg;
            bar.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);max-width:80vw;padding:8px 14px;border-radius:8px;font-size:12px;line-height:1.4;color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.35);background:' + (t === 'error' ? '#c0392b' : (t === 'warning' ? '#b9770e' : '#2c3e50')) + ';';
            doc.body.appendChild(bar);
            setTimeout(() => { try { bar.remove(); } catch (e) { /* ignore */ } }, 4500);
        } catch (e) { console.log('[ACU UI]', msg); }
    };

    const normalizeManualButton = (b) => {
        if (!b || typeof b !== 'object') return null;
        const id = String(b.id || ('mb_' + Math.random().toString(36).slice(2, 9)));
        const label = (String(b.label == null ? '' : b.label).trim() || '手动更新').slice(0, 40);
        let icon = String(b.icon == null ? '' : b.icon).trim();
        if (!/^fa-/.test(icon)) icon = 'fa-bolt';
        let batchSize = parseInt(b.batchSize, 10);
        if (!Number.isFinite(batchSize) || batchSize < 1) batchSize = 3;
        let contextDepth = parseInt(b.contextDepth, 10);
        if (!Number.isFinite(contextDepth) || contextDepth < 0) contextDepth = 3;
        const useAllTables = b.useAllTables !== false;
        const tableKeys = Array.isArray(b.tableKeys) ? b.tableKeys.map(String) : [];
        const tableNames = Array.isArray(b.tableNames) ? b.tableNames.map(String) : [];
        return { id, label, icon, batchSize, contextDepth, useAllTables, tableKeys, tableNames };
    };

    const getManualButtons = () => {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_MANUAL_BUTTONS);
            if (raw === null) {
                return [{ id: 'default', label: '手动更新', icon: 'fa-bolt', batchSize: 3, contextDepth: 3, useAllTables: true, tableKeys: [] }];
            }
            const arr = JSON.parse(raw);
            if (!Array.isArray(arr)) return [];
            return arr.map(normalizeManualButton).filter(Boolean);
        } catch (e) { console.error('[ACU UI] 读取手动按钮配置失败:', e); return []; }
    };

    const saveManualButtons = (arr) => {
        try {
            const clean = (Array.isArray(arr) ? arr : []).map(normalizeManualButton).filter(Boolean);
            localStorage.setItem(STORAGE_KEY_MANUAL_BUTTONS, JSON.stringify(clean));
        } catch (e) { console.error('[ACU UI] 保存手动按钮配置失败:', e); }
    };

    const getManualButtonById = (id) => getManualButtons().find(b => b.id === id) || null;

    const getAvailableTableOptions = () => {
        const out = [];
        const seen = new Set();
        const collect = (raw) => {
            if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { return; } }
            if (!raw || typeof raw !== 'object') return;
            for (const sheetId in raw) {
                if (!/^sheet_/i.test(String(sheetId))) continue;
                const s = raw[sheetId];
                if (!s || !s.name) continue;
                if (seen.has(sheetId)) continue;
                seen.add(sheetId);
                out.push({ key: sheetId, name: String(s.name) });
            }
        };
        try {
            const api = getCore().getDB();
            if (api) {
                // 优先当前运行时数据；读不到时回退到表格模板（模板含每个 sheet 的名称，不依赖当前聊天是否已加载）
                try { collect(api.exportTableAsJson ? api.exportTableAsJson() : null); } catch (e) { /* ignore */ }
                try { collect(api.getTableTemplate ? api.getTableTemplate({ scope: 'chat' }) : null); } catch (e) { /* ignore */ }
                try { collect(api.getTableTemplate ? api.getTableTemplate({ scope: 'global' }) : null); } catch (e) { /* ignore */ }
            }
            try { collect(getTableData(false)); } catch (e) { /* ignore */ }
        } catch (e) { console.warn('[ACU UI] 获取表格列表失败:', e); }
        return out;
    };

    // 在 Vue VNode 树中查找扩展「手动填表」面板暴露的 manualUpdate 组合式 API
    const findManualUpdateApiInVNode = (vnode) => {
        if (!vnode || typeof vnode !== 'object') return null;
        try {
            const comp = vnode.component;
            if (comp) {
                const su = comp.setupState;
                if (su && su.manualUpdate && typeof su.manualUpdate.setManualBatchSize === 'function') {
                    return su.manualUpdate;
                }
                // 某些构建/页面上 setter 直接暴露在 setupState 上
                if (su && typeof su.setManualBatchSize === 'function' && typeof su.setManualContextDepth === 'function') {
                    return { setManualBatchSize: su.setManualBatchSize, setManualContextDepth: su.setManualContextDepth };
                }
                const ex = comp.exposed;
                if (ex && typeof ex.setManualBatchSize === 'function' && typeof ex.setManualContextDepth === 'function') {
                    return { setManualBatchSize: ex.setManualBatchSize, setManualContextDepth: ex.setManualContextDepth };
                }
                if (comp.subTree) {
                    const r = findManualUpdateApiInVNode(comp.subTree);
                    if (r) return r;
                }
            }
            const kids = vnode.children;
            if (Array.isArray(kids)) {
                for (let i = 0; i < kids.length; i++) {
                    const r = findManualUpdateApiInVNode(kids[i]);
                    if (r) return r;
                }
            } else if (kids && typeof kids === 'object' && kids.default) {
                const r = findManualUpdateApiInVNode(kids.default);
                if (r) return r;
            }
            if (vnode.suspense) {
                const r = findManualUpdateApiInVNode(vnode.suspense.activeBranch) || findManualUpdateApiInVNode(vnode.suspense.subTree);
                if (r) return r;
            }
        } catch (e) { /* ignore */ }
        return null;
    };

    // 解析可访问的最外层宿主窗口（与扩展 resolveAcuHost 的逻辑一致，兼容多层 iframe）
    const resolveAcuHostWindows = () => {
        const wins = [];
        const seen = new Set();
        const addWin = (w) => {
            if (!w || seen.has(w)) return;
            try { const d = w.document; if (!d || !d.body) return; } catch (e) { return; }
            seen.add(w);
            wins.push(w);
        };
        // 1) 自身 + 向上 parent 链
        try {
            let w = window;
            while (w) {
                addWin(w);
                let p;
                try { p = w.parent; } catch (e) { break; }
                if (!p || p === w) break;
                w = p;
            }
        } catch (e) { /* ignore */ }
        // 2) 所有已收集窗口的 frames（扩展可能挂在与本 UI 同级的 iframe 里）
        try {
            for (let i = 0; i < wins.length && i < 24; i++) {
                let fr;
                try { fr = wins[i].frames; } catch (e) { continue; }
                if (!fr) continue;
                for (let j = 0; j < fr.length; j++) { try { addWin(fr[j]); } catch (e) { /* ignore */ } }
            }
        } catch (e) { /* ignore */ }
        if (!wins.length) wins.push(window);
        return wins;
    };

    // 在宿主文档中定位扩展已挂载的 Vue 应用及其实例（容错：直接 id 优先，其次扫描带 __vue_app__ 的元素）
    const findAcuV2App = () => {
        const wins = resolveAcuHostWindows();
        const candidates = [];
        for (let i = wins.length - 1; i >= 0; i--) { // 最外层优先
            let doc;
            try { doc = wins[i].document; } catch (e) { continue; }
            if (!doc) continue;
            try {
                const el = doc.getElementById('acu-app-v2');
                if (el && el.__vue_app__) candidates.push({ el, app: el.__vue_app__ });
            } catch (e) { /* ignore */ }
        }
        if (!candidates.length) {
            for (let i = wins.length - 1; i >= 0; i--) {
                let doc;
                try { doc = wins[i].document; } catch (e) { continue; }
                if (!doc || !doc.querySelectorAll) continue;
                let nodes;
                try { nodes = doc.querySelectorAll('*'); } catch (e) { continue; }
                for (let k = 0; k < nodes.length; k++) {
                    const el = nodes[k];
                    if (el && el.__vue_app__) candidates.push({ el, app: el.__vue_app__ });
                }
                if (candidates.length) break;
            }
        }
        let fallback = null;
        for (const c of candidates) {
            try {
                const gp = c.app && c.app.config && c.app.config.globalProperties;
                let pinia = gp && gp.$pinia;
                if (!pinia && c.app && c.app._context && c.app._context.provides) {
                    try {
                        const keys = Reflect.ownKeys(c.app._context.provides);
                        for (let ki = 0; ki < keys.length; ki++) {
                            const v = c.app._context.provides[keys[ki]];
                            if (v && v._s && typeof v._s.get === 'function') { pinia = v; break; }
                        }
                    } catch (e) { /* ignore */ }
                }
                if (pinia && pinia._s && typeof pinia._s.get === 'function') {
                    const cand = { el: c.el, app: c.app, pinia: pinia };
                    let hasAcuRouter = false;
                    try { hasAcuRouter = !!pinia._s.get('acu-v2-router') || !!pinia._s.get('acu-v2-root-shell') || (c.el && c.el.id === 'acu-app-v2'); } catch (e) { /* ignore */ }
                    if (hasAcuRouter) return cand; // 优先返回扩展自己的应用
                    if (!fallback) fallback = cand;
                }
            } catch (e) { /* ignore */ }
        }
        return fallback;
    };

    // 取 Vue 应用根 VNode（不同构建下根实例可能挂在 _container._vnode 而非 _instance.subTree）
    const getAppRootVNode = (app) => {
        if (!app) return null;
        try { if (app._instance && app._instance.subTree) return app._instance.subTree; } catch (e) { /* ignore */ }
        try { if (app._container && app._container._vnode) return app._container._vnode; } catch (e) { /* ignore */ }
        try { if (app._container && app._container.__vue_app__ && app._container.__vue_app__ === app) return app._container._vnode || null; } catch (e) { /* ignore */ }
        return null;
    };

    // 通过扩展已挂载的 Vue 应用，把「合并条数 / 最近层数」写入其内部设置（不改 index.js）
    const applyManualFillConfig = async (cfg) => {
        try {
            let found = findAcuV2App();
            if (!found) {
                // 面板若尚未挂载，尝试通过扩展公开 API 触发一次挂载（随后会立刻隐藏）
                try {
                    const wins = resolveAcuHostWindows();
                    for (let i = 0; i < wins.length; i++) {
                        try {
                            const api = wins[i].AutoCardUpdaterV2API;
                            if (api && typeof api.open === 'function') { api.open(); break; }
                        } catch (e) { /* ignore */ }
                    }
                } catch (e) { /* ignore */ }
                for (let i = 0; i < 20 && !found; i++) {
                    await new Promise(r => setTimeout(r, 50));
                    found = findAcuV2App();
                }
            }
            if (!found) return { ok: false, code: 'no-app' };
            const el = found.el, app = found.app, pinia = found.pinia;
            if (!pinia || !pinia._s || typeof pinia._s.get !== 'function') return { ok: false, code: 'no-pinia' };
            let rootShell = pinia._s.get('acu-v2-root-shell');
            const prevDisplay = el.style.display;
            const prevOpen = rootShell ? rootShell.isOpen : undefined;
            let router = pinia._s.get('acu-v2-router');
            let prevPage;
            try {
                el.style.display = 'none';
                // 先打开外壳：pinia store 是懒创建的，只有外壳渲染后 router store 才会存在并挂载页面
                if (rootShell && typeof rootShell.setOpen === 'function' && !rootShell.isOpen) rootShell.setOpen(true);
                for (let i = 0; i < 24 && (!router || typeof router.setActivePage !== 'function'); i++) {
                    await new Promise(r => setTimeout(r, 25));
                    router = pinia._s.get('acu-v2-router');
                }
                if (!router || typeof router.setActivePage !== 'function') return { ok: false, code: 'no-router' };
                prevPage = router.activePageId;
                router.setActivePage('form-fill');
                let api = null;
                for (let i = 0; i < 60 && !api; i++) {
                    await new Promise(r => setTimeout(r, 25));
                    api = findManualUpdateApiInVNode(getAppRootVNode(app));
                }
                if (!api) return { ok: false, code: 'no-api' };
                let okDepth = (cfg.contextDepth === null || cfg.contextDepth === undefined);
                let okBatch = (cfg.batchSize === null || cfg.batchSize === undefined);
                const miss = [];
                if (!okDepth) {
                    if (typeof api.setManualContextDepth === 'function') {
                        api.setManualContextDepth(Math.max(0, Math.floor(Number(cfg.contextDepth) || 0)));
                        okDepth = true;
                    } else { miss.push('setManualContextDepth'); }
                }
                if (!okBatch) {
                    if (typeof api.setManualBatchSize === 'function') {
                        api.setManualBatchSize(Math.max(1, Math.floor(Number(cfg.batchSize) || 1)));
                        okBatch = true;
                    } else { miss.push('setManualBatchSize'); }
                }
                // 兩個都必須成功，缺一即視為失敗（寧可停止填表，也不能用錯樓層/合併設定）
                if (!okDepth || !okBatch) return { ok: false, code: 'no-setter' + (miss.length ? ':' + miss.join('/') : '') };
                return { ok: true };
            } finally {
                try { if (router && typeof router.setActivePage === 'function' && prevPage !== undefined && prevPage !== null) router.setActivePage(prevPage); } catch (e) { /* ignore */ }
                try { if (rootShell && typeof rootShell.setOpen === 'function' && prevOpen === false) rootShell.setOpen(false); } catch (e) { /* ignore */ }
                el.style.display = prevDisplay;
            }
        } catch (e) {
            console.warn('[ACU UI] applyManualFillConfig 失败:', e);
            return { ok: false, code: 'exc:' + (e && e.message ? e.message : String(e)) };
        }
    };

    // 调试用：控制台执行 __acuManualDebug() 可查看 hook 连接情况
    try {
        const manualDebug = () => {
            try {
                const wins = resolveAcuHostWindows();
                const info = wins.map(w => {
                    let href = '(cross-origin)', appEl = null, vueEls = 0;
                    try { href = (w.location && w.location.href) || 'about:blank'; } catch (e) { /* ignore */ }
                    try {
                        const d = w.document;
                        if (d) {
                            const el = d.getElementById('acu-app-v2');
                            appEl = el ? { exists: true, hasVueApp: !!el.__vue_app__, display: el.style.display } : { exists: false };
                            const all = d.querySelectorAll('*');
                            let c = 0;
                            for (let i = 0; i < all.length; i++) { if (all[i].__vue_app__) c++; }
                            vueEls = c;
                        }
                    } catch (e) { appEl = { err: String(e) }; }
                    return { href: href, appEl: appEl, vueEls: vueEls };
                });
                const found = findAcuV2App();
                let stores = [], hasRouter = false, hasRootShell = false, hasApi = false;
                if (found) {
                    try { stores = Array.from(found.pinia._s.keys()); hasRouter = !!found.pinia._s.get('acu-v2-router'); hasRootShell = !!found.pinia._s.get('acu-v2-root-shell'); } catch (e) { /* ignore */ }
                    try { hasApi = !!findManualUpdateApiInVNode(getAppRootVNode(found.app)); } catch (e) { /* ignore */ }
                }
                return { windowCount: wins.length, windows: info, foundApp: !!found, piniaStores: stores, hasRouter: hasRouter, hasRootShell: hasRootShell, hasManualUpdateApi: hasApi };
            } catch (e) { return { error: String(e) }; }
        };
        const wins = resolveAcuHostWindows();
        for (let i = 0; i < wins.length; i++) { try { wins[i].__acuManualDebug = manualDebug; } catch (e) { /* ignore */ } }
        try { window.__acuManualDebug = manualDebug; } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }

    // 执行前的二次确认：以「气泡」形式显示在触发按钮正上方，避免屏幕居中打扰
    const showManualConfirm = (btn, anchorEl) => new Promise((resolve) => {
        const { $ } = getCore();
        if (!$) { try { resolve(window.confirm('确定执行「' + (btn.label || '手动更新') + '」吗？')); } catch (e) { resolve(true); } return; }
        $('.acu-manual-confirm-pop').remove();
        const cfg = getConfig();
        const opts = getAvailableTableOptions();
        const nameByKey = {};
        opts.forEach(o => { nameByKey[o.key] = o.name; });
        const storedNames = Array.isArray(btn.tableNames) ? btn.tableNames : [];
        const resolveTableName = (k, i) => {
            if (nameByKey[k]) return nameByKey[k];
            if (storedNames[i]) return storedNames[i];
            if (/^sheet_/i.test(String(k))) return '未知表格（' + k + '）';
            return k;
        };
        let tableNames;
        if (btn.useAllTables) {
            tableNames = opts.map(o => o.name);
        } else if (Array.isArray(btn.tableKeys) && btn.tableKeys.length) {
            tableNames = btn.tableKeys.map((k, i) => resolveTableName(k, i));
        } else {
            tableNames = [];
        }
        const tableText = tableNames.length ? tableNames.join('、') : (btn.useAllTables ? '全部表格' : '未选择表格（不会填写任何表）');
        const pop = $(`
            <div class="acu-manual-confirm-pop acu-theme-${cfg.theme}">
                <div class="acu-mconf-arrow"></div>
                <div class="acu-mconf-title"><i class="fa-solid fa-circle-question"></i> 再次确定</div>
                <div class="acu-mconf-body">
                    <div>确定要执行「<b>${escapeHtml(btn.label || '手动更新')}</b>」吗？</div>
                    <div class="acu-mconf-meta">合并条数：${btn.batchSize} ｜ 最近层数：${btn.contextDepth}</div>
                    <div class="acu-mconf-tables">将填写的表格：<b>${escapeHtml(tableText)}</b></div>
                </div>
                <div class="acu-mconf-btns">
                    <button type="button" class="acu-mconf-btn" id="mconf-cancel">取消</button>
                    <button type="button" class="acu-mconf-btn acu-mconf-primary" id="mconf-ok">确定执行</button>
                </div>
            </div>`);
        // 以按钮所在父容器为定位基准，避免 fixed 受全屏/contain/跨文档影响而跑到左上角
        const anchor = anchorEl && anchorEl.jquery ? anchorEl[0] : anchorEl;
        const adoc = (anchor && anchor.ownerDocument) || document;
        const awin = adoc.defaultView || window;
        try { adoc.querySelectorAll('.acu-manual-confirm-pop').forEach(n => { if (n !== pop[0]) n.remove(); }); } catch (e) { /* ignore */ }
        // 氣泡必須掛在「有實際尺寸、且能接收點擊」的定位容器上。
        // 球模式(ball mode)下觸發按鈕位於 .acu-ball-ring（0×0 且 pointer-events:none），
        // 若照舊掛在 anchor.parentNode 會導致：定位基準塌成主圓點原點→氣泡跑到主圓點上；且繼承 pointer-events:none→按鈕點不到。
        // 因此偵測到在球模式時，改掛到全螢幕的 .acu-managed-host(fixed inset:0)，並顯式開啟氣泡自身的 pointer-events。
        let ballHost = null;
        try { ballHost = (anchor && anchor.closest) ? anchor.closest('.acu-managed-host') : null; } catch (e) { ballHost = null; }
        let popHost = ballHost || ((anchor && anchor.parentNode) ? anchor.parentNode : null);
        if (!popHost) {
            try { popHost = adoc.querySelector('.acu-nav-actions-area') || null; } catch (e) { popHost = null; }
        }
        if (!popHost) popHost = adoc.body || document.body;
        if (ballHost) { try { pop[0].style.pointerEvents = 'auto'; } catch (e) { /* ignore */ } }
        // 氣泡在球模式被掛到 .acu-managed-host（.acu-wrapper 之外），而主題強調色
        // （--acu-highlight / --acu-accent / --acu-title-color）是寫在 .acu-wrapper 的行內樣式上，
        // 氣泡繼承不到就會退回橘色預設值。這裡把 .acu-wrapper 的實際色票複製到氣泡上，
        // 讓「再次確認」氣泡的按鈕/邊框顏色與圓點 UI 保持一致。
        try {
            const wrapEl = adoc.querySelector('.acu-wrapper');
            if (wrapEl && pop[0] && pop[0].style) {
                const ws = awin.getComputedStyle(wrapEl);
                ['--acu-highlight', '--acu-highlight-bg', '--acu-accent', '--acu-title-color'].forEach((v) => {
                    const val = ws.getPropertyValue(v);
                    if (val && val.trim()) pop[0].style.setProperty(v, val.trim());
                });
            }
        } catch (e) { /* ignore */ }
        try {
            const cs = awin.getComputedStyle(popHost);
            if (cs && cs.position === 'static') popHost.style.position = 'relative';
        } catch (e) { /* ignore */ }
        try { popHost.appendChild(pop[0]); }
        catch (e) {
            try { $(adoc.body || document.body).append(pop); } catch (e2) { $('body').append(pop); }
            popHost = pop[0].parentNode || popHost;
        }
        const reposition = () => {
            let pw = pop.outerWidth();
            if (!pw) pw = 300;
            let pr = null, br = null;
            try { pr = popHost && popHost.getBoundingClientRect ? popHost.getBoundingClientRect() : null; } catch (e) { pr = null; }
            try { br = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null; } catch (e) { br = null; }
            if (!br) {
                if (popHost && adoc.body && popHost === adoc.body) { pop.css({ left: '8px', top: '8px' }); }
                else { const h0 = pop.outerHeight() || 0; pop.css({ left: '4px', top: (-h0 - 9) + 'px', right: 'auto', bottom: 'auto' }); }
                return;
            }
            if (!pr) { pop.css({ left: '8px', top: '8px' }); return; }
            const parentW = popHost.clientWidth || pw;
            const maxW = Math.max(180, parentW - 8);
            if (pw > maxW) { pop.css({ width: maxW + 'px', maxWidth: maxW + 'px' }); pw = maxW; }
            const ph = pop.outerHeight() || 0;
            const bLeft = br.left - pr.left;
            const bTop = br.top - pr.top;
            const bW = br.width || anchor.offsetWidth || 0;
            const bH = br.height || anchor.offsetHeight || 0;
            let left = bLeft + bW / 2 - pw / 2;
            left = Math.max(4, Math.min(left, parentW - pw - 4));
            let top = bTop - ph - 9;
            let below = false;
            if (pr.top + top < 4) { top = bTop + bH + 9; below = true; }
            pop.css({ left: left + 'px', top: top + 'px', bottom: 'auto', right: 'auto' });
            const arrow = pop.find('.acu-mconf-arrow');
            const ax = Math.max(6, Math.min(bLeft + bW / 2 - left - 5, pw - 16));
            if (below) {
                arrow.css({ left: ax + 'px', top: '-6px', bottom: 'auto', transform: 'rotate(45deg)' });
            } else {
                arrow.css({ left: ax + 'px', bottom: '-6px', top: 'auto', transform: 'rotate(225deg)' });
            }
        };
        reposition();

        const finish = (v) => {
            try { pop.remove(); } catch (e) { /* ignore */ }
            try { adoc.removeEventListener('click', onOutside, true); } catch (e) { /* ignore */ }
            try { awin.removeEventListener('resize', reposition, true); } catch (e) { /* ignore */ }
            try { awin.removeEventListener('scroll', onScrollClose, true); } catch (e) { /* ignore */ }
            try { adoc.removeEventListener('keydown', onKey, true); } catch (e) { /* ignore */ }
            resolve(v);
        };
        const onScrollClose = () => finish(false);
        const onKey = (e) => { if (e.key === 'Escape') finish(false); };
        awin.addEventListener('resize', reposition, true);
        awin.addEventListener('scroll', onScrollClose, true);
        adoc.addEventListener('keydown', onKey, true);
        pop.on('click', '#mconf-ok', (e) => { e.preventDefault(); e.stopPropagation(); finish(true); });
        pop.on('click', '#mconf-cancel', (e) => { e.preventDefault(); e.stopPropagation(); finish(false); });
        pop.on('click', (e) => { e.stopPropagation(); });
        const onOutside = (e) => {
            try { if (e && e.target && e.target.closest && e.target.closest('.acu-manual-confirm-pop')) return; } catch (err) { /* ignore */ }
            finish(false);
        };
        setTimeout(() => { try { adoc.addEventListener('click', onOutside, true); } catch (e) { /* ignore */ } }, 0);
    });

    const runManualButton = async (btnId, anchorEl) => {
        const api = getCore().getDB();
        if (!api || typeof api.manualUpdate !== 'function') {
            uiHint('无法调用数据库更新接口', 'error');
            return;
        }
        const btn = getManualButtonById(btnId) || { label: '手动更新', batchSize: 3, contextDepth: 3, useAllTables: true, tableKeys: [] };
        let anchorElResolved = anchorEl;
        if (!anchorElResolved) {
            try {
                const safeId = String(btnId).replace(/["\\]/g, '\\$&');
                anchorElResolved = document.querySelector('.acu-manual-btn[data-manual-id="' + safeId + '"]');
            } catch (e) { anchorElResolved = null; }
        }
        const confirmed = await showManualConfirm(btn, anchorElResolved);
        if (!confirmed) return;
        try {
            if (btn.useAllTables) {
                if (api.clearManualSelectedTables) api.clearManualSelectedTables();
            } else if (Array.isArray(btn.tableKeys) && btn.tableKeys.length && api.setManualSelectedTables) {
                api.setManualSelectedTables(btn.tableKeys);
            } else if (api.clearManualSelectedTables) {
                api.clearManualSelectedTables();
            }
        } catch (e) { console.warn('[ACU UI] 设置填表范围失败:', e); }

        let applyRes = null;
        try { applyRes = await applyManualFillConfig({ batchSize: btn.batchSize, contextDepth: btn.contextDepth }); }
        catch (e) { console.warn('[ACU UI] 应用手动填表配置失败:', e); }
        const applied = !!(applyRes && applyRes.ok);
        if (!applied) {
            // 絕不降級使用全局設定：寧可不填，也不能用錯誤的樓層內容寫入表格
            try { console.info('[ACU UI] 手动填表 hook 连接诊断：', window.__acuManualDebug ? window.__acuManualDebug() : 'n/a'); } catch (e) { /* ignore */ }
            uiHint('無法正確設定「每 N 條 AI 回覆合併為一次填表」/「手動處理最近 N 層」，已停止本次填表，以免用錯誤樓層內容寫入表格。（診斷碼：' + ((applyRes && applyRes.code) || 'unknown') + '）', 'error');
            return;
        }

        try { await api.manualUpdate({ confirm: false }); }
        catch (e) { console.error('[ACU UI] 手动更新失败:', e); uiHint('手动更新失败', 'error'); }
    };

    const showManualButtonsManager = () => {
        const { $ } = getCore();
        $('.acu-manual-mgr-overlay').remove();
        const config = getConfig();
        const options = getAvailableTableOptions();
        let drafts = getManualButtons().map(b => ({ ...b, tableKeys: Array.isArray(b.tableKeys) ? [...b.tableKeys] : [] }));
        // 若当前聊天读不到表格数据，用草稿里已保存的 tableKeys 补齐选项，避免表格勾选列表空白
        try {
            const knownKeys = new Set(options.map(o => o.key));
            drafts.forEach(d => {
                (Array.isArray(d.tableKeys) ? d.tableKeys : []).forEach((k, i) => {
                    if (!knownKeys.has(k)) {
                        knownKeys.add(k);
                        const nm = (Array.isArray(d.tableNames) && d.tableNames[i]) || ('未知表格（' + k + '）');
                        options.push({ key: k, name: nm });
                    }
                });
            });
        } catch (e) { /* ignore */ }
        const inputStyle = 'padding:5px 8px;border:1px solid var(--acu-border);border-radius:7px;background:var(--acu-input-bg);color:var(--acu-text-main);font-size:12px;box-sizing:border-box;width:100%;';
        const MANUAL_ICON_CHOICES = ['fa-bolt','fa-wand-magic-sparkles','fa-wand-sparkles','fa-dice','fa-dice-d20','fa-scroll','fa-book','fa-book-open','fa-user','fa-users','fa-heart','fa-star','fa-crown','fa-shield-halved','fa-fire','fa-dragon','fa-ghost','fa-mask','fa-flask','fa-gem','fa-coins','fa-map','fa-compass','fa-flag','fa-clock','fa-calendar','fa-list','fa-table','fa-pen-nib','fa-feather','fa-bell','fa-cloud','fa-moon','fa-sun','fa-skull','fa-hand-fist','fa-hat-wizard','fa-magnifying-glass','fa-rotate','fa-broom','fa-cubes','fa-database','fa-sliders','fa-check','fa-plus','fa-gear','fa-lightbulb'];

        const cardHtml = (b, i) => `
            <div class="acu-manual-card" data-draft-id="${escapeHtml(b.id || '')}" style="border:1px solid var(--acu-border);border-radius:10px;padding:12px;margin-bottom:12px;background:var(--acu-bg-panel);">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
                    <div class="acu-manual-order" style="display:flex;flex-direction:column;gap:2px;flex:0 0 auto;">
                        <button type="button" class="acu-manual-up" title="上移" ${i === 0 ? 'disabled' : ''} style="border:1px solid var(--acu-border);background:var(--acu-input-bg);color:var(--acu-text-main);border-radius:5px;cursor:pointer;padding:1px 7px;font-size:10px;line-height:1.1;"><i class="fa-solid fa-chevron-up"></i></button>
                        <button type="button" class="acu-manual-down" title="下移" ${i === (drafts.length - 1) ? 'disabled' : ''} style="border:1px solid var(--acu-border);background:var(--acu-input-bg);color:var(--acu-text-main);border-radius:5px;cursor:pointer;padding:1px 7px;font-size:10px;line-height:1.1;"><i class="fa-solid fa-chevron-down"></i></button>
                    </div>
                    <i class="fa-solid ${b.icon || 'fa-bolt'} acu-manual-preview" style="font-size:16px;width:20px;text-align:center;color:var(--acu-highlight);"></i>
                    <input class="acu-manual-label" value="${escapeHtml(b.label)}" placeholder="按钮名称" style="flex:1;${inputStyle}">
                    <button type="button" class="acu-manual-del" title="删除此按钮" style="background:none;border:none;cursor:pointer;color:#e74c3c;font-size:14px;padding:4px;"><i class="fa-solid fa-trash"></i></button>
                </div>
                <div style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--acu-text-sub);margin-bottom:10px;">
                    <span>图标（点击选择）</span>
                    <button type="button" class="acu-icon-pick" style="display:flex;align-items:center;gap:6px;padding:5px 8px;border:1px solid var(--acu-border);border-radius:7px;background:var(--acu-input-bg);color:var(--acu-text-main);font-size:12px;cursor:pointer;width:100%;max-width:280px;">
                        <i class="fa-solid ${(b.icon || 'fa-bolt')} acu-icon-pick-preview"></i>
                        <span class="acu-icon-pick-text" style="flex:1;text-align:left;">选择图标</span>
                        <i class="fa-solid fa-chevron-down" style="opacity:.55;font-size:10px;"></i>
                    </button>
                    <input type="hidden" class="acu-manual-icon" value="${escapeHtml(b.icon || 'fa-bolt')}">
                    <div class="acu-icon-palette" style="display:none;grid-template-columns:repeat(8,1fr);gap:2px;max-height:150px;overflow:auto;padding:6px;border:1px solid var(--acu-border);border-radius:8px;background:var(--acu-bg-panel);">
                        ${MANUAL_ICON_CHOICES.map(ic => `<button type="button" class="acu-icon-choice" data-icon="${ic}" title="${ic}" style="border:1px solid transparent;background:none;border-radius:6px;padding:5px 0;cursor:pointer;color:var(--acu-text-main);font-size:15px;"><i class="fa-solid ${ic}"></i></button>`).join('')}
                    </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
                    <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--acu-text-sub);">每 N 条 AI 回复合并为一次填表<input type="number" min="1" step="1" class="acu-manual-batch" value="${b.batchSize}" style="${inputStyle}"></label>
                    <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--acu-text-sub);">手动处理最近 N 层（0 = 全部）<input type="number" min="0" step="1" class="acu-manual-depth" value="${b.contextDepth}" style="${inputStyle}"></label>
                </div>
                <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--acu-text-main);"><input type="checkbox" class="acu-manual-all" ${b.useAllTables ? 'checked' : ''}> 使用全部表格</label>
                <div class="acu-manual-tables" style="display:${b.useAllTables ? 'none' : 'grid'};grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:4px 10px;max-height:150px;overflow:auto;margin-top:8px;padding:8px;border:1px dashed var(--acu-border);border-radius:8px;">
                    ${options.length ? options.map(o => `<label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--acu-text-main);min-width:0;"><input type="checkbox" class="acu-manual-table-cb" value="${escapeHtml(o.key)}" ${b.tableKeys.includes(o.key) ? 'checked' : ''}> <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(o.name)}</span></label>`).join('') : '<span style="font-size:12px;color:var(--acu-text-sub);">暂无可用表格</span>'}
                </div>
            </div>`;

        const dialog = $(`
            <div class="acu-edit-overlay acu-manual-mgr-overlay">
                <style>
                    .acu-manual-order button { transition: color .1s ease, border-color .1s ease; }
                    .acu-manual-order button:hover:not(:disabled) { color: var(--acu-highlight) !important; border-color: var(--acu-highlight) !important; }
                    .acu-manual-order button:disabled { opacity: .3; cursor: default; }
                </style>
                <div class="acu-edit-dialog acu-theme-${config.theme}" style="max-width:780px;height:86vh;max-height:86vh;">
                    <div class="acu-edit-title" style="display:flex;justify-content:space-between;align-items:center;">
                        <span><i class="fa-solid fa-bolt"></i> 管理手动更新按钮</span>
                    </div>
                    <div class="acu-settings-content" style="flex:1;overflow-y:auto;padding:16px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
                            <button type="button" class="acu-dialog-btn" id="mgr-add" style="color:var(--acu-highlight);font-weight:bold;"><i class="fa-solid fa-plus"></i> 新增按钮</button>
                            <span style="font-size:11px;color:var(--acu-text-sub);text-align:right;line-height:1.4;">点击卡片左侧的 ▲ / ▼ 按钮可上移或下移调整顺序。每个按钮点击时，按其各自的合并条数 / 最近层数 / 表格范围执行一次手动填表。「图标」点击后从弹出的图标面板中选择。</span>
                        </div>
                        <div id="mgr-list"></div>
                    </div>
                    <div class="acu-dialog-btns">
                        <button type="button" class="acu-dialog-btn" id="mgr-cancel">取消</button>
                        <button type="button" class="acu-dialog-btn acu-btn-confirm" id="mgr-save" style="color:var(--acu-highlight)"><i class="fa-solid fa-check"></i> 保存</button>
                    </div>
                </div>
            </div>
        `);
        const $list = dialog.find('#mgr-list');
        const renderList = () => {
            $list.html(drafts.length
                ? drafts.map(cardHtml).join('')
                : '<div style="text-align:center;color:var(--acu-text-sub);font-size:13px;padding:30px 0;">还没有按钮，点击「新增按钮」创建。</div>');
        };
        renderList();
        $('body').append(dialog);

        const readCard = ($card, idx) => {
            const draftId = $card.attr('data-draft-id');
            const base = (draftId && drafts.find(d => d.id === draftId)) || drafts[idx] || {};
            const label = String($card.find('.acu-manual-label').val() == null ? '' : $card.find('.acu-manual-label').val()).trim() || '手动更新';
            let icon = String($card.find('.acu-manual-icon').val() == null ? '' : $card.find('.acu-manual-icon').val()).trim();
            if (!/^fa-/.test(icon)) icon = 'fa-bolt';
            let batchSize = parseInt($card.find('.acu-manual-batch').val(), 10);
            if (!Number.isFinite(batchSize) || batchSize < 1) batchSize = 3;
            let contextDepth = parseInt($card.find('.acu-manual-depth').val(), 10);
            if (!Number.isFinite(contextDepth) || contextDepth < 0) contextDepth = 3;
            const useAllTables = $card.find('.acu-manual-all').is(':checked');
            const tableKeys = [];
            const tableNames = [];
            $card.find('.acu-manual-table-cb:checked').each(function () {
                const k = String($(this).val());
                tableKeys.push(k);
                const o = options.find(x => x.key === k);
                tableNames.push(o ? o.name : k);
            });
            // 保留当前聊天中不存在、但按钮原本已选择的表格，避免保存时被清空
            const optKeys = new Set(options.map(o => o.key));
            (Array.isArray(base.tableKeys) ? base.tableKeys : []).forEach((k, i) => {
                if (!optKeys.has(k) && tableKeys.indexOf(k) === -1) {
                    tableKeys.push(k);
                    tableNames.push((Array.isArray(base.tableNames) && base.tableNames[i]) || k);
                }
            });
            return { id: base.id || ('mb_' + Math.random().toString(36).slice(2, 9)), label: label.slice(0, 40), icon, batchSize, contextDepth, useAllTables, tableKeys, tableNames };
        };
        const syncDraftsFromDom = () => {
            drafts = $list.find('.acu-manual-card').map(function (i) { return readCard($(this), i); }).get();
        };

        dialog.on('click', '.acu-icon-pick', function (e) {
            e.preventDefault(); e.stopPropagation();
            const $pal = $(this).closest('.acu-manual-card').find('.acu-icon-palette');
            $pal.css('display', $pal.css('display') === 'none' ? 'grid' : 'none');
        });
        dialog.on('click', '.acu-icon-choice', function (e) {
            e.preventDefault(); e.stopPropagation();
            const ic = String($(this).data('icon') || 'fa-bolt');
            const $card = $(this).closest('.acu-manual-card');
            $card.find('.acu-manual-icon').val(ic);
            $card.find('.acu-icon-pick-preview').attr('class', 'fa-solid ' + ic + ' acu-icon-pick-preview');
            $card.find('.acu-manual-preview').attr('class', 'fa-solid ' + ic + ' acu-manual-preview');
            $card.find('.acu-icon-palette').css('display', 'none');
        });
        dialog.on('change', '.acu-manual-all', function () {
            $(this).closest('.acu-manual-card').find('.acu-manual-tables').css('display', this.checked ? 'none' : 'grid');
        });
        dialog.on('click', '.acu-manual-del', function (e) {
            e.preventDefault(); e.stopPropagation();
            const idx = parseInt($(this).closest('.acu-manual-card').index(), 10);
            syncDraftsFromDom();
            if (idx >= 0) drafts.splice(idx, 1);
            renderList();
        });
        dialog.on('click', '#mgr-add', function (e) {
            e.preventDefault(); e.stopPropagation();
            syncDraftsFromDom();
            drafts.push({ id: 'mb_' + Math.random().toString(36).slice(2, 9), label: '手动更新', icon: 'fa-bolt', batchSize: 3, contextDepth: 3, useAllTables: true, tableKeys: [] });
            renderList();
        });
        // ===== 上下移動排序：點擊卡片左側 ▲ / ▼ 按鈕調整位置 =====
        const moveCard = ($btn, dir) => {
            const $card = $btn.closest('.acu-manual-card');
            const idx = $list.children('.acu-manual-card').index($card);
            if (idx < 0) return;
            // 先從 DOM 收集最新輸入值，再依索引在 drafts 中交換，最後重繪
            syncDraftsFromDom();
            const to = idx + dir;
            if (to < 0 || to >= drafts.length) return;
            const item = drafts.splice(idx, 1)[0];
            drafts.splice(to, 0, item);
            renderList();
        };
        dialog.on('click', '.acu-manual-up', function (e) {
            e.preventDefault(); e.stopPropagation();
            moveCard($(this), -1);
        });
        dialog.on('click', '.acu-manual-down', function (e) {
            e.preventDefault(); e.stopPropagation();
            moveCard($(this), 1);
        });

        dialog.on('click', '#mgr-cancel', function (e) { e.preventDefault(); dialog.remove(); });
        dialog.on('click', '#mgr-save', function (e) {
            e.preventDefault();
            syncDraftsFromDom();
            saveManualButtons(drafts);
            // 让主界面的手动按钮顺序与卡片顺序保持一致（若存在自定义按钮顺序则同步手动按钮的相对次序）
            try {
                const saved = getSavedActionOrder();
                if (Array.isArray(saved) && saved.length) {
                    const manualKeys = drafts.map(d => 'acu-manual-btn-' + d.id);
                    const manualSet = new Set(manualKeys);
                    let firstManualPos = -1;
                    for (let i = 0; i < saved.length; i++) { if (manualSet.has(saved[i])) { firstManualPos = i; break; } }
                    if (firstManualPos >= 0) {
                        const before = saved.slice(0, firstManualPos).filter(k => !manualSet.has(k));
                        const after = saved.slice(firstManualPos).filter(k => !manualSet.has(k));
                        saveActionOrder(before.concat(manualKeys).concat(after));
                    }
                }
            } catch (err) { /* ignore */ }
            dialog.remove();
            uiHint('已保存手动更新按钮', 'success');
            renderInterface(false);
        });
        dialog.on('click', function (e) { if ($(e.target).hasClass('acu-edit-overlay')) { dialog.remove(); } });
    };

    const renderInterface = (forceRefresh = false) => {
        const { $ } = getCore();
        if (!$) return;
        renderLock++;
        try {
             const $lastPanel = $('.acu-panel-content');
            if ($lastPanel.length) { globalScrollTop = $lastPanel.scrollTop(); }

            const rawData = getTableData(forceRefresh) || {};
            const allTables = processJsonData(rawData);
            const tables = {};
            const optionTables = [];

            const config = getConfig();

            if(allTables) {
                 Object.keys(allTables).forEach(k => {
                     if (k.includes('选项')) {
                         if (config.showOptionPanel !== false) {
                             optionTables.push(allTables[k]);
                         }
                     } else {
                         tables[k] = allTables[k];
                     }
                 });
            }

            currentDiffMap = generateDiffMap(rawData);
            const savedOrder = getSavedTableOrder();
            let orderedNames = Object.keys(tables);
            if (savedOrder) orderedNames = savedOrder.filter(n => tables[n]).concat(orderedNames.filter(n => !savedOrder.includes(n)));

            const hiddenTables = getHiddenTables();
            const showDash = config.showDashboard !== false;
            const dashPos = config.dashboardPosition;
            const activeTab = getActiveTabState();
            let currentTabName = activeTab;

            if (isEditingOrder) currentTabName = null;

            if (currentTabName === TAB_DASHBOARD && dashPos !== 'panel') currentTabName = null;
            if (currentTabName && currentTabName !== TAB_DASHBOARD && !tables[currentTabName]) currentTabName = null;

            let colorVal = HIGHLIGHT_COLORS[config.highlightColor];
        if (!colorVal && config.highlightColor && String(config.highlightColor).startsWith('#')) {
            colorVal = { main: config.highlightColor, bg: config.highlightColor + '1a' };
        }
        colorVal = colorVal || HIGHLIGHT_COLORS.orange;
            let titleColorVal = 'var(--acu-text-main)';
        if (config.customTitleColor) {
             const tRaw = config.titleColor;
             if (tRaw && String(tRaw).startsWith('#')) {
                 titleColorVal = tRaw;
             } else {
                 titleColorVal = (HIGHLIGHT_COLORS[tRaw] || HIGHLIGHT_COLORS.orange).main;
             }
        }
            const showPanel = !isCollapsed && currentTabName !== null;
            const tableHeights = getTableHeights();
            let styleHeight = 'height:auto; max-height:500px;';

            if (currentTabName && (tables[currentTabName] || currentTabName === TAB_DASHBOARD)) {
                const h = tableHeights[currentTabName];
                styleHeight = h ? `height:${h}px; max-height:95vh;` : `height:60vh; max-height:95vh;`;
            }

            const gridCols = config.gridColumns > 0 ? `repeat(${config.gridColumns}, 1fr)` : 'repeat(auto-fill, minmax(110px, 1fr))';
            const collapseStyle = config.collapseStyle || 'bar';
            const collapsePos = config.collapsePosition || 'center';

            const isAlreadyVisible = $('#acu-data-area').hasClass('visible');

            const actionBtns = {
                'acu-btn-open-db': `<button class="acu-action-btn" id="acu-btn-open-db" title="打开数据库首页"><i class="fa-solid fa-database"></i></button>`,
                'acu-btn-open-visualizer': `<button class="acu-action-btn" id="acu-btn-open-visualizer" title="打开表格编辑器"><i class="fa-solid fa-table-cells"></i></button>`
            };
            const manualBtns = getManualButtons();
            manualBtns.forEach(cfg => {
                const btnId = 'acu-manual-btn-' + cfg.id;
                actionBtns[btnId] = `<button class="acu-action-btn acu-manual-btn" id="${btnId}" data-manual-id="${escapeHtml(cfg.id)}" title="${escapeHtml(cfg.label)}（点击手动更新）"><i class="fa-solid ${cfg.icon || 'fa-bolt'}"></i><span>${escapeHtml(cfg.label)}</span></button>`;
            });
            actionBtns['acu-btn-manual-config'] = `<button class="acu-action-btn" id="acu-btn-manual-config" title="管理手动更新按钮"><i class="fa-solid fa-sliders"></i></button>`;
            actionBtns['acu-btn-settings'] = `<button class="acu-action-btn" id="acu-btn-settings" title="全能设置"><i class="fa-solid fa-cog"></i></button>`;
            actionBtns['acu-btn-toggle'] = `<button class="acu-action-btn" id="acu-btn-toggle" title="${isCollapsed ? '展开' : '收起'}"><i class="fa-solid ${isCollapsed ? 'fa-chevron-up' : 'fa-chevron-down'}"></i></button>`;

            const baseActionOrder = ['acu-btn-open-db', 'acu-btn-open-visualizer']
                .concat(manualBtns.map(c => 'acu-manual-btn-' + c.id))
                .concat(['acu-btn-manual-config', 'acu-btn-settings', 'acu-btn-toggle']);
            const savedActionOrder = getSavedActionOrder();
            let finalActionOrder;
            if (Array.isArray(savedActionOrder) && savedActionOrder.length) {
                finalActionOrder = savedActionOrder.filter(k => actionBtns[k]);
                baseActionOrder.forEach(k => {
                    if (finalActionOrder.includes(k)) return;
                    const basePos = baseActionOrder.indexOf(k);
                    let insertAt = finalActionOrder.length;
                    for (let j = 0; j < finalActionOrder.length; j++) {
                        const bp = baseActionOrder.indexOf(finalActionOrder[j]);
                        if (bp !== -1 && bp > basePos) { insertAt = j; break; }
                    }
                    finalActionOrder.splice(insertAt, 0, k);
                });
            } else {
                finalActionOrder = baseActionOrder;
            }

            let navActionsHtml = '';
            finalActionOrder.forEach(k => { if (actionBtns[k]) navActionsHtml += actionBtns[k]; });

            const orderControlsHtml = isEditingOrder
                ? `<div class="acu-order-controls visible" id="acu-order-hint" style="display:flex;justify-content:space-between;align-items:center"><span style="color:var(--acu-title-color);font-weight:bold;">点击表格调整位置</span><div><button id="acu-btn-cancel-mode" style="margin-right:5px;cursor:pointer;background:var(--acu-btn-bg);border:1px solid var(--acu-border);padding:3px 8px;border-radius:4px;color:var(--acu-title-color)">取消</button><button id="acu-btn-save-mode" style="cursor:pointer;background:var(--acu-btn-active-bg);border:none;padding:3px 8px;border-radius:4px;color:var(--acu-btn-active-text);font-weight:bold">保存</button></div></div>`
                : `<div class="acu-order-controls" id="acu-order-hint"></div>`;

            let contentHtml = '';
            if (currentTabName === TAB_DASHBOARD) {
                contentHtml = renderDashboard(tables);
            } else if (currentTabName && tables[currentTabName]) {
                contentHtml = renderTableContent(tables[currentTabName], currentTabName);
            }

            const currentOptionStr = JSON.stringify(optionTables);
            if (currentOptionStr !== lastOptionDataCheck) {
                hideOptionsUntilUpdate = false;
                lastOptionDataCheck = currentOptionStr;
            }

            let optionBtnContent = '';
            let optBtnCount = 0; if (optionTables.length > 0 && !hideOptionsUntilUpdate) {
                let buttonsHtml = '';
                let hasBtns = false;
                optionTables.forEach(table => {
                    if(table.rows) {
                         table.rows.forEach(row => {
                              row.forEach((cell, idx) => {
                                   if(idx > 0 && cell) {
                                       buttonsHtml += `<button class="acu-opt-btn" data-val="${encodeURIComponent(cell)}">${cell}</button>`;
                                       hasBtns = true; optBtnCount++;
                                   }
                              });
                         });
                    }
                });
                if (hasBtns) {
                    optionBtnContent = buttonsHtml;
                }
            }


            let optGridCols = 4;
            if (optBtnCount > 0) {
                 if (optBtnCount <= 4) optGridCols = optBtnCount;
                 else if (optBtnCount % 4 === 0) optGridCols = 4;
                 else if (optBtnCount % 3 === 0) optGridCols = 3;
                 else optGridCols = 4;
            }
            const cssVars = `--acu-opt-cols:repeat(${optGridCols}, 1fr); --acu-card-width:${config.cardWidth}px; --acu-font-size:${config.fontSize}px; --acu-opt-font-size:${config.optionFontSize || 13}px; --acu-dash-font-size:${config.dashboardFontSize || 13}px; --acu-highlight:${colorVal.main}; --acu-highlight-bg:${colorVal.bg}; --acu-accent:${colorVal.main}; --acu-title-color:${titleColorVal}; --acu-nav-cols:${gridCols}; --acu-text-max-height:${config.limitLongText!==false?'80px':'none'}; --acu-text-overflow:${config.limitLongText!==false?'auto':'visible'}`;
            if (showDash) ensureDashConfig(tables);
            const dashChanged = !!(showDash && dashboardHasChanges(tables));

            const ballMode = isManagedChatSurface();
            let html;
            if (ballMode) {
                const ballTables = orderedNames.filter(name => !hiddenTables.includes(name));
                let subdots = '';
                if (showDash && dashPos === 'panel') {
                    subdots += `<button class="acu-nav-btn acu-subdot acu-cat-other${currentTabName === TAB_DASHBOARD ? ' active' : ''}" data-table="${TAB_DASHBOARD}" title="仪表盘"><i class="fa-solid fa-tachometer-alt"></i><span>仪表盘</span></button>`;
                }
                if (ballTables.length) {
                    subdots += `<button class="acu-subdot acu-subgroup acu-cat-table" type="button" data-group="tables" title="表格列表（共 ${ballTables.length} 张，移入展开）"><i class="fa-solid fa-table-list"></i><span>表格</span></button>`;
                }
                const actionLabelMap = {
                    'acu-btn-open-db': '数据库',
                    'acu-btn-open-visualizer': '编辑器',
                    'acu-btn-manual-config': '按钮管理',
                    'acu-btn-settings': '设置'
                };
                finalActionOrder.forEach(k => {
                    if (k === 'acu-btn-toggle') return;
                    const raw = actionBtns[k];
                    if (!raw) return;
                    const catCls = k.indexOf('acu-manual-btn-') === 0 ? ' acu-cat-form' : ' acu-cat-other';
                    let html = String(raw)
                        .replace('class="acu-action-btn', 'class="acu-action-btn acu-subdot acu-subdot-action' + catCls);
                    if (!/<span[\s>]/i.test(html)) {
                        const idm = html.match(/id="([^"]+)"/);
                        const key = idm ? idm[1] : k;
                        let label = actionLabelMap[key];
                        if (!label) { const tm = html.match(/title="([^"]*)"/); label = tm ? tm[1] : ''; }
                        html = html.replace(/<\/button>\s*$/, `<span>${escapeHtml(label)}</span></button>`);
                    }
                    subdots += html;
                });
                let subPills = '';
                ballTables.forEach(name => {
                    const iconClass = getIconForTableName(name);
                    const active = currentTabName === name ? ' active' : '';
                    subPills += `<button class="acu-nav-btn acu-subpill acu-cat-table${active}" data-table="${escapeHtml(name)}" title="${escapeHtml(name)}"><i class="fa-solid ${iconClass}"></i><span>${escapeHtml(name)}</span></button>`;
                });
                const subringHtml = subPills ? `<div class="acu-ball-subring" id="acu-ball-subring">${subPills}</div>` : '';
                html = `
                <div class="acu-wrapper acu-theme-${config.theme} acu-ball-mode" style="${cssVars}">
                    <div class="acu-data-display acu-layout-${config.layout} ${showPanel ? 'visible' : ''} ${isAlreadyVisible ? 'acu-no-anim' : ''}" id="acu-data-area" style="${styleHeight}">
                        ${contentHtml}
                    </div>
                    <div class="acu-ball-dock" id="acu-ball-dock" data-side="right">
                        <div class="acu-ball-hoverpad" id="acu-ball-hoverpad"></div>
                        <button class="acu-ball-main" id="acu-ball-main" type="button"></button>
                        <div class="acu-ball-ring" id="acu-ball-ring">${subdots}</div>
                        ${subringHtml}
                    </div>
                </div>`;
            } else {
                html = `
                <div class="acu-wrapper acu-theme-${config.theme}" style="${cssVars}">
                    <div class="acu-data-display acu-layout-${config.layout} ${showPanel ? 'visible' : ''} ${isAlreadyVisible ? 'acu-no-anim' : ''}" id="acu-data-area" style="${styleHeight}">
                        ${contentHtml}
                    </div>
                    <div class="acu-nav-container ${isCollapsed ? 'collapsed' : ''} ${isEditingOrder ? 'editing-order' : ''} acu-collapse-${collapseStyle} acu-pill-${collapsePos}" id="acu-nav-bar">
                        ${orderControlsHtml}
                        <div class="acu-nav-tabs-area">
                            ${(showDash && dashPos === 'panel') ? `<button class="acu-nav-btn ${currentTabName === TAB_DASHBOARD ? 'active' : ''} ${dashChanged ? 'acu-dash-nav-changed' : ''}" data-table="${TAB_DASHBOARD}"><i class="fa-solid fa-tachometer-alt"></i><span>仪表盘</span></button>` : ''}
            `;
                orderedNames.forEach(name => {
                    if (hiddenTables.includes(name)) return;
                    let iconClass = getIconForTableName(name);
                    const isActive = currentTabName === name ? 'active' : '';
                    html += `<button class="acu-nav-btn ${isActive}" data-table="${name}"><i class="fa-solid ${iconClass}"></i><span>${name}</span></button>`;
                });
                html += `   </div>
                        <div class="acu-nav-separator"></div>
                        <div class="acu-nav-actions-area">
                            ${navActionsHtml}
                        </div>
                    </div>
                </div>`;
            }
            insertHtmlToPage(html);

            try {
                if (showDash && dashPos === 'embedded') {
                     const dashHtml = renderDashboard(tables, true);
                     injectEmbeddedDashboard(dashHtml, `acu-theme-${config.theme}`, cssVars);
                } else {
                     $('.acu-embedded-dashboard-container').remove();
                }

                if (optionBtnContent) {
                    injectIndependentOptions(optionBtnContent, `acu-theme-${config.theme}`, cssVars);
                } else {
                    $('.acu-embedded-options-container').remove();
                }
            } catch (injErr) {
                // 關鍵：儀表盤/按鈕注入出錯時，絕不能跳過下面的 bindEvents，
                // 否則新面板 DOM 沒有任何事件（右鍵選單、切換表格都會失效）。
                console.error('[ACU UI] 儀表盤/按鈕注入失敗（已忽略，事件仍會綁定）:', injErr);
            }

            bindEvents(tables);
            if (ballMode) initBallDock();
            if (globalScrollTop > 0) {
                $('.acu-panel-content').scrollTop(globalScrollTop);
            }
            if (isEditingOrder) initSortable();
            dbgRender++;
            try { dbgMode = isManagedChatSurface() ? 'ball' : 'classic'; dbgDash = config.dashboardPosition || ''; const _ks = Object.keys(tables); dbgTables = _ks.length + (_ks.length ? ' ' + _ks.slice(0, 6).join(',') : ''); } catch (e) {}
            acuDbgHud();
            lastPaintedDataSig = sigOf(rawData);
            lastPaintedSnapSig = sigOf(loadSnapshot());
        } catch(e) { console.error("UI Render Error:", e); }
        finally { renderLock--; }
    };


    const toPlainInsertText = (value) => {
        if (value === undefined || value === null) return '';
        const holder = document.createElement('template');
        holder.innerHTML = String(value);
        return (holder.content.textContent || '').replace(/\u00a0/g, ' ').trim();
    };

    const dashInsertBtn = (text) => {
        const clean = String(text || '').trim();
        if (!clean) return '';
        return `<button type="button" class="acu-dash-insert-btn" title="插入到输入框光标处" data-insert="${encodeURIComponent(clean)}"><i class="fa-solid fa-arrow-turn-down"></i></button>`;
    };

    // 與 Choice 插件的 insert 一致：失焦後 selectionStart/End 仍是點擊前的光標，有選區則替換。
    const insertTextAtInputCursor = (text) => {
        const win = window.parent || window;
        const doc = win.document || document;
        const ta = doc.getElementById('send_textarea') || document.getElementById('send_textarea');
        if (!ta) {
            const toast = win.toastr || window.toastr;
            if (toast) toast.error('发送框不可用，无法插入');
            return;
        }
        const cur = String(ta.value ?? '');
        const pos = ta.selectionStart ?? cur.length;
        const end = ta.selectionEnd ?? pos;
        ta.value = cur.slice(0, pos) + text + cur.slice(end);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.dispatchEvent(new Event('change', { bubbles: true }));
        const caret = pos + String(text).length;
        try {
            ta.focus();
            ta.setSelectionRange(caret, caret);
        } catch (err) { /* 个别环境不允许设置选区 */ }
    };

    const renderDashboard = (tables, isEmbedded = false) => {
        const config = getConfig();
        const dashConfig = ensureDashConfig(tables);

        const defaults = {
            'slot_1_1': {isEmpty:true}, 'slot_1_2': {isEmpty:true},
            'slot_2_1': {isEmpty:true}, 'slot_2_2': {isEmpty:true},
            'slot_3_1': {isEmpty:true}, 'slot_3_2': {isEmpty:true},
            'slot_4_1': {isEmpty:true}, 'slot_4_2': {isEmpty:true},
            'slot_5_1': {isEmpty:true}, 'slot_5_2': {isEmpty:true},
            'slot_6_1': {isEmpty:true}, 'slot_6_2': {isEmpty:true}
        };

        const getSlotCfg = (id) => ({ ...defaults[id], ...(dashConfig[id] || {}) });

        const findKey = (keyword, exact = false) => {
            if (!keyword) return null;
            return Object.keys(tables).find(k => exact ? k === keyword : k.includes(keyword));
        };

        const renderFirstRowAllCols = (slotId) => {
            const cfg = getSlotCfg(slotId);
            const keyword = cfg.text;
            const key = findKey(keyword);
            const table = key ? tables[key] : null;

            if (!table || !table.rows || table.rows.length === 0) {
                return `<div style="padding:15px; color:var(--acu-text-sub); font-size:12px; text-align:center;">未找到表格: ${keyword}</div>`;
            }

            const headers = table.headers || [];
            let targetRow = table.rows[0];
            let targetRowIdx = 0;

            if (cfg.card) {
                const foundIdx = table.rows.findIndex(r => r[1] === cfg.card);
                if (foundIdx >= 0) {
                    targetRow = table.rows[foundIdx];
                    targetRowIdx = foundIdx;
                }
            }

            const items = [];
            const colsToShow = (cfg.showCols && cfg.showCols.length > 0) ? cfg.showCols.map(Number) : null;

            targetRow.forEach((cell, idx) => {
                if (idx === 0) return;
                if (colsToShow && !colsToShow.includes(idx)) return;

                const label = headers[idx] || `列${idx}`;
                if (cell !== undefined && cell !== null && String(cell).trim() !== '') {
                    const changed = dashChangesEnabled() && cellTouched(key, targetRowIdx, idx);
                    const insertText = toPlainInsertText(cell);
                    items.push(`
                        <div class="acu-dash-stat-row acu-dash-data-item${changed ? ' acu-dash-changed' : ''}" data-tname="${key}" data-row="${targetRowIdx}" data-col="${idx}" style="display:flex; justify-content:flex-start; align-items:center; padding:8px 10px; background:var(--acu-btn-bg); border-radius:8px; border:1px solid transparent; width:100%; box-sizing:border-box;">
                            <span class="acu-dash-stat-label" style="font-size:1em; margin-right:8px; white-space:normal; overflow-wrap:break-word; flex-shrink:0; width:90px;">${label}</span>
                            <span class="acu-dash-stat-val" style="color:var(--acu-text-main); font-weight:bold; font-size:1em; white-space:pre-wrap; word-break:break-word; text-align:left;">${cell}</span>
                            ${dashInsertBtn(insertText)}
                        </div>
                    `);
                }
            });

            // 显示顺序：asc 保持原顺序，desc 倒序
            if (cfg.sortOrder === 'desc') items.reverse();
            const itemsHtml = items.join('');

            return `<div class="acu-dash-char-info" style="display:flex; flex-direction:column; gap:8px; overflow-y: visible; height: auto; padding-right: 4px;">${itemsHtml}</div>`;
        };

        const renderSecondColCapsules = (slotId) => {
            const cfg = getSlotCfg(slotId);
            const keyword = cfg.text;
            const key = findKey(keyword);
            const table = key ? tables[key] : null;

            if (!table || !table.rows || table.rows.length === 0) {
                 return `<div style="padding:15px; color:var(--acu-text-sub); font-size:12px; text-align:center;">未找到表格: ${keyword}</div>`;
            }

            const targetColIdx = (cfg.capCol !== undefined && cfg.capCol !== null) ? parseInt(cfg.capCol) : 1;
            const capCols = cfg.capCols || 0;

            let gridStyleOverride = '';
            if (capCols > 0) {
                gridStyleOverride = `grid-template-columns: repeat(${capCols}, 1fr) !important;`;
            }

            let iconHtml = '';
            if (capCols === 2) {
                const iconClass = getIconForTableName(key);
                iconHtml = `<i class="fa-solid ${iconClass}" style="margin-right:6px; opacity:0.7; font-size:0.9em;"></i>`;
            }

            const items = [];
            table.rows.forEach((row, rIdx) => {
                const val = row[targetColIdx] !== undefined ? row[targetColIdx] : '';
                if (val && String(val).trim() !== '') {
                    const flexStyle = capCols === 2 ? 'display:flex; align-items:center; justify-content:center;' : '';
                    const changed = dashChangesEnabled() && rowTouched(key, rIdx, row);
                    items.push(`<div class="acu-dash-npc-item acu-dash-interactive acu-dash-data-item${changed ? ' acu-dash-changed' : ''}" data-tname="${key}" data-row="${rIdx}" data-col="${targetColIdx}" style="cursor:pointer; padding:10px 10px; background:var(--acu-table-head); border-radius:8px; border:1px solid transparent; font-size:0.9em; font-weight:500; transition:all 0.2s; ${flexStyle}">${iconHtml}${val}${dashInsertBtn(toPlainInsertText(val))}</div>`);
                }
            });

            // 显示顺序：asc 保持原顺序，desc 倒序
            if (cfg.sortOrder === 'desc') items.reverse();
            const itemsHtml = items.join('');

            const customStyle = 'height: auto; ' + gridStyleOverride;

            return `<div class="acu-dash-npc-grid acu-no-scrollbar" style="${customStyle}">${itemsHtml}</div>`;
        };

        const renderSlotContent = (slotId) => {
            const cfg = getSlotCfg(slotId);
            if (cfg.isEmpty) {
                return `<div style="width:100%; height:100%; min-height:120px; display:flex; flex-direction:column; align-items:center; justify-content:center; opacity:0.6;">
                    <button class="acu-slot-setting-btn" data-slot="${slotId}" style="width:40px; height:40px; border-radius:50%; background:transparent; color:var(--acu-text-sub); border:2px dashed var(--acu-text-sub); cursor:pointer; display:flex; align-items:center; justify-content:center; font-size:16px; transition:all 0.2s;">
                        <i class="fa-solid fa-plus"></i>
                    </button>
                    <div style="margin-top:8px; font-size:12px; color:var(--acu-text-sub);">点击配置</div>
                </div>`;
            }
            if (cfg.rule === 'kv') return renderFirstRowAllCols(slotId);
            return renderSecondColCapsules(slotId);
        };

        const getSlotTitle = (slotId) => {
            const cfg = getSlotCfg(slotId);
            return cfg.isEmpty ? '未配置' : cfg.title;
        };

        const renderSlotWrapper = (slotId, contentHtml) => {
             const cfg = getSlotCfg(slotId);
             if (cfg.isEmpty) {
                 return `<div class="acu-dash-card" style="position:relative; border: 2px dashed var(--acu-border); background: rgba(0,0,0,0.02); box-shadow:none;">
                    ${contentHtml}
                 </div>`;
             }
             const editBtn = isDashEditing ?
                `<button class="acu-slot-setting-btn" data-slot="${slotId}" style="position:absolute; top:8px; right:8px; z-index:10; width:24px; height:24px; border-radius:50%; background:var(--acu-btn-active-bg); color:#fff; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 5px rgba(0,0,0,0.2);"><i class="fa-solid fa-cog" style="font-size:12px;"></i></button>` : '';

             return `
                <div class="acu-dash-card" style="position:relative; width:100%; box-sizing:border-box; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;">
                    ${editBtn}
                    <div class="acu-dash-title">${cfg.title || '未命名'}</div>
                    ${contentHtml}
                </div>
             `;
        };

        const getTabEditBtn = (sid) => isDashEditing ?
             `<button class="acu-slot-setting-btn" data-slot="${sid}" style="margin-left:5px; width:20px; height:20px; border-radius:50%; background:var(--acu-btn-active-bg); color:#fff; border:none; cursor:pointer; display:inline-flex; align-items:center; justify-content:center;"><i class="fa-solid fa-cog" style="font-size:10px;"></i></button>` : '';

        // 整组卡槽都未配置时，编辑模式下只渲染一条紧凑的“添加”条（不占用已配置卡片的高度）
        const renderEmptyGroupBar = (slotIds) => {
            const targetSlot = slotIds.find(id => getSlotCfg(id).isEmpty) || slotIds[0];
            return `<div class="acu-dash-empty-group" style="flex:0 0 auto; width:100%; box-sizing:border-box; padding:6px 16px;">
                <button class="acu-slot-setting-btn acu-dash-empty-add" data-slot="${targetSlot}">
                    <i class="fa-solid fa-plus"></i><span>未配置 · 点击添加</span>
                </button>
            </div>`;
        };

        const render3In1Group = (groupId, slotIds, minHeight, isAutoHeight) => {
            const configuredIds = slotIds.filter(id => !getSlotCfg(id).isEmpty);

            // 整组未配置：正常模式完全不渲染；编辑模式只留紧凑添加条，避免挤占已配置卡片空间
            if (configuredIds.length === 0) {
                return isDashEditing ? renderEmptyGroupBar(slotIds) : '';
            }

            const visibleIds = isDashEditing ? slotIds : configuredIds;

            let header = '<div class="acu-tab-header">';
            let body = '<div class="acu-tab-content-container" style="flex:1;">';

            let activeIndex = 0;
            if (dashChangesEnabled() && !isDashEditing) {
                const changedAt = visibleIds.findIndex(sid => slotShowsChange(tables, getSlotCfg(sid)));
                if (changedAt >= 0) activeIndex = changedAt;
            } else if (isDashEditing) {
                // 编辑模式下优先定位到已配置的卡槽，避免默认停在空卡槽的“点击配置”占位
                const firstConfigured = visibleIds.findIndex(sid => !getSlotCfg(sid).isEmpty);
                if (firstConfigured >= 0) activeIndex = firstConfigured;
            }

            visibleIds.forEach((sid, i) => {
                const active = i === activeIndex ? 'active' : '';
                const title = getSlotTitle(sid);
                const tabId = `${groupId}-${sid}`;
                const tabChanged = slotShowsChange(tables, getSlotCfg(sid)) ? ' acu-dash-tab-changed' : '';
                header += `<div class="acu-tab-btn ${active}${tabChanged}" data-target="${tabId}" data-slot="${sid}">${title} ${getTabEditBtn(sid)}</div>`;
                body += `<div id="${tabId}" class="acu-tab-pane ${active}">${renderSlotContent(sid)}</div>`;
            });
            header += '</div>';
            body += '</div>';

                const flexStyle = 'flex: 1 1 auto;';

            return `<div class="acu-dash-card" style="${minHeight ? 'min-height:'+minHeight+';' : ''} width:100%; box-sizing:border-box; display:flex; flex-direction:column; padding:0; overflow:visible; gap:0; ${flexStyle} min-height: 0;">
                <div style="padding:10px 16px 0 16px;">${header}</div>
                <div class="acu-no-scrollbar" style="padding:6px 16px 16px 16px; flex:1 1 auto; overflow-y:visible;">${body}</div>
            </div>`;
        };

                const c1Ids = ['slot_1_1', 'slot_1_2', 'slot_2_1', 'slot_2_2'];
        const c2Ids = ['slot_3_1', 'slot_3_2', 'slot_4_1', 'slot_4_2'];
        const c3Ids = ['slot_5_1', 'slot_5_2', 'slot_6_1', 'slot_6_2'];

        const hasC1 = isDashEditing || c1Ids.some(id => !getSlotCfg(id).isEmpty);
        const hasC2 = isDashEditing || c2Ids.some(id => !getSlotCfg(id).isEmpty);
        const hasC3 = isDashEditing || c3Ids.some(id => !getSlotCfg(id).isEmpty);

        let activeCols = 0;
        if (hasC1) activeCols++;
        if (hasC2) activeCols++;
        if (hasC3) activeCols++;

        const gridStyle = activeCols > 0 ? `grid-template-columns: repeat(${activeCols}, 1fr) !important;` : 'display: flex; flex-direction: column;';

        const content = `
            <div class="acu-dash-container" style="${gridStyle}">
                ${hasC1 ? `<div class="acu-dash-col">
                    ${render3In1Group('grp_1', ['slot_1_1', 'slot_1_2'], null, true)}
                    ${render3In1Group('grp_2', ['slot_2_1', 'slot_2_2'], null, false)}
                </div>` : ''}
                ${hasC2 ? `<div class="acu-dash-col">
                    ${render3In1Group('grp_3', ['slot_3_1', 'slot_3_2'], null, true)}
                    ${render3In1Group('grp_4', ['slot_4_1', 'slot_4_2'], null, false)}
                </div>` : ''}
                ${hasC3 ? `<div class="acu-dash-col">
                    ${render3In1Group('grp_5', ['slot_5_1', 'slot_5_2'], null, true)}
                    ${render3In1Group('grp_6', ['slot_6_1', 'slot_6_2'], null, false)}
                </div>` : ''}
            </div>
        `;

        if (isEmbedded) {
            return content;
        }

        const html = `
            <div class="acu-panel-header">
                <div class="acu-panel-title${dashboardHasChanges(tables) ? ' acu-dash-header-changed' : ''}">
                    <i class="fa-solid fa-tachometer-alt"></i> 仪表盘
                    <span class="acu-dash-version" style="font-size: 11px; margin-left: 6px; color: var(--acu-text-sub); opacity: 0.7; font-weight: normal;">${ACU_UI_VERSION}</span>
                    ${isDashEditing ? '<span style="font-size:12px; margin-left:10px; color:var(--acu-highlight); background:var(--acu-highlight-bg); padding:2px 8px; border-radius:4px;">编辑模式</span>' : ''}
                </div>
                <div class="acu-header-actions">
                    <div class="acu-header-btn-group" style="display:flex; gap:6px; align-items:center;">
                        <button class="acu-header-btn" id="acu-btn-dash-edit" title="${isDashEditing ? '退出编辑' : '编辑仪表盘'}">
                            <i class="fa-solid ${isDashEditing ? 'fa-check' : 'fa-edit'}" style="${isDashEditing ? 'color:var(--acu-highlight)' : ''}"></i>
                        </button>
                        <button class="acu-header-btn acu-height-drag-handle" data-table="acu_tab_dashboard_home" title="按住拖动调整高度">
                            <i class="fa-solid fa-arrows-up-down"></i>
                        </button>

                        <button class="acu-header-btn" id="acu-btn-close" title="关闭">
                            <i class="fa-solid fa-times"></i>
                        </button>
                    </div>
                </div>
            </div>

            <div class="acu-panel-content acu-dash-panel-content" style="overflow-y:auto; padding:0;">
                ${content}
            </div>
        `;
        return html;
    };

    const placeChatAnchors = () => {
        const { $ } = getCore();
        if (!$) return false;
        const config = getConfig();
        const managed = isManagedChatSurface();
        const $chat = $('#chat');
        // 非托管（原版 SillyTavern / 舊 TauriTavern）保持原本行為：#chat 不在就早退
        if (!managed && !$chat.length) return false;

        const $wrapper = $('.acu-wrapper');
        if ($wrapper.length) {
            if (managed) {
                // 托管模式：主面板固定挂在 #chat 之外的宿主容器里；host 只佔一條固定細高度，
                // 完整面板以 hover/聚焦/釘住時向上浮出（不改變流高度 → 聊天內容不跳動）
                const $host = getOrCreateManagedHost($);
                if ($wrapper.parent()[0] !== $host[0]) $host.append($wrapper);
                updateManagedHostPosition($);
                refreshManagedHostVisibility($);
                bindManagedHostPin($);
            } else if (config.frontendPosition === 'message') {
                if ($chat.length) {
                    const $lastMes = $chat.find('.mes').last();
                    if ($lastMes.length) {
                        const $block = $lastMes.find('.mes_block').length ? $lastMes.find('.mes_block') : $lastMes;
                        if ($block.children().last()[0] !== $wrapper[0]) $block.append($wrapper);
                    }
                }
            } else {
                if ($chat.length) {
                    const lastChild = $chat.children().last()[0];
                    if (lastChild && lastChild !== $wrapper[0] && ($(lastChild).hasClass('mes') || $(lastChild).hasClass('message-body'))) {
                        $chat.append($wrapper);
                    }
                }
            }
        }

        const dashPos = config.dashboardPosition;
        const $aiBlock = getLatestAiMessageBlock($);
        let dashReinjected = false;
        if ($aiBlock.length) {
            const $dash = $('.acu-embedded-dashboard-container');
            const $opts = $('.acu-embedded-options-container');
            if ($dash.length && $dash.parent()[0] !== $aiBlock[0]) {
                if ($opts.length && $opts.parent()[0] === $aiBlock[0]) $opts.before($dash);
                else $aiBlock.append($dash);
            }
            if ($opts.length && $opts.parent()[0] !== $aiBlock[0]) $aiBlock.append($opts);
            if (!$('.acu-embedded-dashboard-container').length && lastEmbeddedDashPayload && config.showDashboard !== false && dashPos === 'embedded') {
                injectEmbeddedDashboard(lastEmbeddedDashPayload.htmlContent, lastEmbeddedDashPayload.themeClass, lastEmbeddedDashPayload.cssVars);
                dashReinjected = true;
            }
            if (!$('.acu-embedded-options-container').length && lastEmbeddedOptPayload && config.showOptionPanel !== false) {
                injectIndependentOptions(lastEmbeddedOptPayload.htmlContent, lastEmbeddedOptPayload.themeClass, lastEmbeddedOptPayload.cssVars);
                dashReinjected = true;
            }
        }
        if (dashReinjected) {
            // 被外部重繪（如 MVU 重新處理變量）移除後，這裡會用 lastEmbeddedDashPayload 重新注入。
            // 首次注入分支只綁了標題摺疊，沒有套 bindEvents 的全套動態事件（.acu-tab-btn 等）。
            // 排一次完整 rebuild（renderInterface(true) → bindEvents）把事件全部補回並重讀資料。
            scheduleChatAnchorSync({ rebuild: true, delay: 0 });
            return false;
        }

        const wantDash = config.showDashboard !== false && dashPos === 'embedded';
        const dashMissing = wantDash && $aiBlock.length && !$('.acu-embedded-dashboard-container').length;
        return !$('.acu-wrapper').length || dashMissing;
    };

    const scheduleChatAnchorSync = (opts = {}) => {
        if (stopped) return;
        if (opts.rebuild) anchorWantRebuild = true;
        const delay = opts.delay != null ? opts.delay : (anchorWantRebuild ? 350 : 80);
        clearTimeout(anchorTimer);
        anchorTimer = setTimeout(() => {
            anchorTimer = null;
            if (stopped) return;
            if (renderLock > 0) {
                scheduleChatAnchorSync();
                return;
            }
            const rebuild = anchorWantRebuild;
            anchorWantRebuild = false;
            if (rebuild) {
                renderInterface(true);
                return;
            }
            if (placeChatAnchors()) {
                if (Date.now() - lastAnchorRebuildAt < 800) return;
                lastAnchorRebuildAt = Date.now();
                renderInterface(false);
            }
        }, delay);
    };

    // 確保 #chat 的 DOM 變更能被觀察（初次載入時 #chat 可能還沒生成，故獨立、可重試）
    const ensureChatObserver = () => {
        if (!observer) observer = new MutationObserver(function () { scheduleChatAnchorSync(); });
        let chatEl = null;
        try {
            const { $ } = getCore();
            chatEl = ($ && $('#chat')[0]) || document.getElementById('chat') || null;
            if (!chatEl) {
                const p = window.parent;
                if (p && p !== window) { try { chatEl = p.document.getElementById('chat'); } catch (e) { chatEl = null; } }
            }
        } catch (e) { chatEl = null; }
        if (chatEl && chatEl !== chatObservedEl) {
            try { observer.disconnect(); } catch (e) { /* ignore */ }
            try { observer.observe(chatEl, { childList: true, subtree: true }); chatObservedEl = chatEl; }
            catch (e) { chatObservedEl = null; }
        }
    };

    // 巡檢：修正「載入時 #chat / MVU 尚未就緒」導致面板（含內嵌儀表盤）偶發不出現
    const reconcilePresence = () => {
        if (stopped || renderLock > 0) return;
        ensureChatObserver();
        const { $ } = getCore();
        if (!$) return;
        const $w = $('.acu-wrapper');
        const wrapperEl = $w[0];
        if (!wrapperEl || !wrapperEl.isConnected) {
            console.info('[ACU UI] 巡檢：面板缺失，自動重建');
            scheduleChatAnchorSync({ rebuild: true, delay: 0 });
            return;
        }
        if (isManagedChatSurface()) {
            // 托管 / 球模式：位置與顯示由滾動、拖曳維護；但若 MVU「重新處理變量」等
            // 使底層資料變動，這裡定期偵測並刷新面板（會重新綁定事件），避免右鍵選單、
            // 切換表格等互動在資料更新後失效。
            try {
                if ((++reconcileTick % 2) === 0) {
                    const d = getTableData(true);
                    if (d && sigOf(d) !== lastPaintedDataSig) {
                        scheduleChatAnchorSync({ rebuild: true, delay: 0 });
                    }
                }
            } catch (e) { /* ignore */ }
            return;
        }
        if (placeChatAnchors()) scheduleChatAnchorSync({ delay: 0 });
    };

    // 捕獲階段(document, capture)事件委派：不依賴具體 DOM 節點是否被重建/替換，
    // 只要事件冒泡前先經過 document 捕獲階段就一定命中，可用來救援被外部（MVU/聊天重繪）
    // 換掉而遺失事件綁定的內嵌儀表盤互動。
    let captureDoc = null;
    let captureDispatch = null;
    const installCaptureDelegation = (doc) => {
        if (!doc || doc.__acuCaptureBound) return;
        doc.__acuCaptureBound = true;
        const h = function (ev) {
            try { if (captureDispatch) captureDispatch(ev); }
            catch (e) { console.error('[ACU UI] capture dispatch error:', e); }
        };
        try { doc.addEventListener('click', h, true); doc.addEventListener('contextmenu', h, true); } catch (e) {}
        captureDoc = doc;
    };

    const releaseTurnBaseline = () => {
        clearTimeout(unfreezeTimer);
        unfreezeTimer = setTimeout(() => {
            unfreezeTimer = null;
            turnBaselineFrozen = false;
        }, 1200);
    };

    const bindSillyTavernLifecycle = () => {
        if (stopped || stUnsubs.length) return;
        const w = window.parent || window;
        let ctx = null;
        try {
            ctx = w.SillyTavern?.getContext?.() || (typeof w.getContext === 'function' ? w.getContext() : null);
        } catch (e) { ctx = null; }
        const es = ctx?.eventSource;
        if (!es?.on) {
            if (stBindTries++ < 15) stBindTimer = setTimeout(bindSillyTavernLifecycle, 1000);
            return;
        }
        const types = ctx.event_types || {};
        const listen = (name, fn) => {
            if (!name) return;
            es.on(name, fn);
            stUnsubs.push({ es, name, fn });
        };
        const onSend = () => freezeTurnBaseline();
        const onSettled = () => {
            scheduleChatAnchorSync({ rebuild: true, delay: 450 });
            releaseTurnBaseline();
        };
        listen(types.MESSAGE_SENT || 'message_sent', onSend);
        listen(types.GENERATION_STARTED || 'generation_started', onSend);
        listen(types.GENERATION_ENDED || 'generation_ended', onSettled);
        listen(types.MESSAGE_RECEIVED || 'message_received', onSettled);
        listen(types.CHARACTER_MESSAGE_RENDERED || 'character_message_rendered', () => scheduleChatAnchorSync());
        listen(types.USER_MESSAGE_RENDERED || 'user_message_rendered', () => scheduleChatAnchorSync());
        listen(types.MESSAGE_SWIPED || 'message_swiped', () => scheduleChatAnchorSync());
        listen(types.MESSAGE_DELETED || 'message_deleted', () => scheduleChatAnchorSync());
        listen(types.CHAT_CHANGED || 'chat_id_changed', () => {
            turnBaselineFrozen = false;
            const db = getCore().getDB();
            const data = db?.exportTableAsJson?.();
            if (snapshotHasSheets(data)) saveSnapshot(data);
            currentDiffMap.clear();
            scheduleChatAnchorSync({ rebuild: true, delay: 200 });
        });
    };

    const insertHtmlToPage = (html) => {
        const { $ } = getCore();
        const $chat = $('#chat');
        const config = getConfig();
        const managed = isManagedChatSurface();

        $('.acu-wrapper').remove();

        const $newContent = $(html);

        if (managed) {
            // 托管模式：主面板挂到 #chat 之外的宿主容器，绝非 #chat 的直接子节点；
            // host 固定细高度 + hover/钉住时向上浮层展开，流高度恒定，聊天内容不跳动。
            const $host = getOrCreateManagedHost($);
            $host.append($newContent);
            updateManagedHostPosition($);
            refreshManagedHostVisibility($);
            bindManagedHostPin($);
            return;
        }

        if (config.frontendPosition === 'message') {
             const $lastMes = $chat.find('.mes').last();
             if ($lastMes.length) {
                 const $targetBlock = $lastMes.find('.mes_block').length ? $lastMes.find('.mes_block') : $lastMes;
                 $targetBlock.append($newContent);
             } else {
                 if ($chat.length) $chat.append($newContent); else $('body').append($newContent);
             }
        } else {
            if ($chat.length) { $chat.append($newContent); } else { $('body').append($newContent); }
        }

        ensureChatObserver();
    };

    const renderTableContent = (tableData, tableName) => {
        if (!tableData || !tableData.rows.length) return `<div class="acu-panel-header"><div class="acu-panel-title">${tableName} ${(tableData && tableData._missingInfo) ? '<span style="color:#e74c3c;font-weight:bold;">缺少' + tableData._missingInfo + '</span>' : ((tableData && tableData._hasWarning) ? '<span style="color:#e74c3c;font-weight:bold;">数量异常</span>' : '<span style="color:var(--acu-text-sub);font-weight:normal;">0</span>')}</div><div class="acu-header-actions"><button class="acu-header-btn" id="acu-btn-close" title="关闭"><i class="fa-solid fa-times"></i></button></div></div><div class="acu-panel-content"><div style="text-align:center;color:var(--acu-text-sub);padding:20px;">暂无数据</div></div>`;

        const headers = tableData.headers.slice(1);
        let titleColIndex = 1;const codeIdx = tableData.headers.findIndex(h => h && (String(h).includes('编码') || String(h).includes('索引')));if (codeIdx > 0) titleColIndex = codeIdx;

        const config = getConfig();
        const itemsPerPage = config.itemsPerPage || 20;

        const savedStyles = getTableStyles();
        const currentStyle = savedStyles[tableName] || 'list';
        const isListMode = currentStyle === 'list';

        const checkRowChanged = (realIdx, row) => {
            if (currentDiffMap.has(`${tableName}-row-${realIdx}`)) return true;
            for (let c = 1; c < row.length; c++) {
                if (currentDiffMap.has(`${tableName}-${realIdx}-${c}`)) return true;
            }
            return false;
        };

        let processedRows = tableData.rows.map((row, index) => ({
            data: row,
            originalIndex: index,
            hasChange: checkRowChanged(index, row)
        }));

        if (currentSearchTerm) {
               processedRows = processedRows.filter(item => item.data.some(cell => String(cell).toLowerCase().includes(currentSearchTerm)));
        }

        const reverseTables = getReverseOrderTables();
        const isReversed = reverseTables.includes(tableName);
        const isSortModified = true;

        processedRows.sort((a, b) => {
            if (isSortModified) {
                if (a.hasChange && !b.hasChange) return -1;
                if (!a.hasChange && b.hasChange) return 1;
            }
            if (isReversed) {
                return b.originalIndex - a.originalIndex;
            } else {
                return a.originalIndex - b.originalIndex;
            }
        });

        const displayTotal = processedRows.length;
        const totalPages = Math.ceil(displayTotal / itemsPerPage) || 1;
        const displayPages = Math.ceil(displayTotal / itemsPerPage) || 1;

        if (currentPage > totalPages) currentPage = 1;
        if (currentPage < 1) currentPage = 1;

        const startIdx = (currentPage - 1) * itemsPerPage;
        const endIdx = startIdx + itemsPerPage;
        const slicedRows = processedRows.slice(startIdx, endIdx);

        const selectedCount = Array.from(selectedRows.values()).filter(s => s.tableName === tableName).length;
        const isBatchMode = isMultiSelectMode && selectedCount > 0;

        let html = `
            <div class="acu-panel-header">
                  <div class="acu-panel-title">
                    ${tableName} ${(tableData && tableData._missingInfo) ? '<span style="color:#e74c3c;font-weight:bold;">缺少' + tableData._missingInfo + '</span>' : ((tableData && tableData._hasWarning) ? '<span style="color:#e74c3c;font-weight:bold;">数量异常</span>' : '<span style="color:var(--acu-text-sub);font-weight:normal;">' + displayTotal + '</span>')}
                    ${isBatchMode ? `<span style="margin-left:10px; font-size:12px; color:var(--acu-highlight); background:var(--acu-highlight-bg); padding:2px 8px; border-radius:4px;">已选 ${selectedCount}</span>` : ''}
                </div>
                <div class="acu-header-actions">
                    <div class="acu-header-btn-group" style="display:flex; gap:6px; align-items:center;">
                        <button class="acu-header-btn" id="acu-btn-search-toggle" title="搜索" style="${currentSearchTerm ? 'display:none' : ''}">
                            <i class="fa-solid fa-search"></i>
                        </button>
                        <input type="text" class="acu-search-input" id="acu-search-input" placeholder="搜索..." value="${currentSearchTerm}" style="${currentSearchTerm ? '' : 'display:none'}; width: 120px; margin-right: 4px; padding-left: 10px;" />
                        ${isMultiSelectMode ? `
                        <button class="acu-header-btn" id="acu-btn-exit-multiselect" title="退出多选">
                            <i class="fa-solid fa-times"></i>
                        </button>
                        ` : `
                        <button class="acu-header-btn" id="acu-btn-multiselect" title="多选">
                            <i class="fa-solid fa-check-square"></i>
                        </button>
                        `}
                        <button class="acu-header-btn" id="acu-btn-switch-style" data-table="${tableName}" title="切换视图 (当前: ${isListMode?'单列':'双列'})">
                            <i class="fa-solid ${isListMode ? 'fa-list' : 'fa-th-large'}"></i>
                        </button>
                        <button class="acu-header-btn acu-height-drag-handle" data-table="${tableName}" title="按住拖动调整高度 (双击重置)">
                            <i class="fa-solid fa-arrows-up-down"></i>
                        </button>
                        <button class="acu-header-btn" id="acu-btn-refresh" title="刷新数据">
                            <i class="fa-solid fa-sync-alt"></i>
                        </button>
                        <button class="acu-header-btn" id="acu-btn-close" title="关闭">
                            <i class="fa-solid fa-times"></i>
                        </button>
                    </div>
                </div>
            </div>
            <div class="acu-panel-content">
                <div class="acu-card-grid">`;

        slicedRows.forEach((item) => {
            const row = item.data;
            const realIndex = item.originalIndex;
             const cardTitle = row[titleColIndex] || '未命名';
            const showDefaultIndex = (titleColIndex === 1);
            const isRowNew = currentDiffMap.has(`${tableName}-row-${realIndex}`);
            const rowClass = isRowNew && config.highlightNew ? 'acu-highlight-changed' : '';
            const rowKey = `${tableName}-${realIndex}`;
            const isSelected = selectedRows.has(rowKey);
            const isPendingDelete = pendingDeletes.has(`${tableName}-row-${realIndex}`);

            const titleChanged = currentDiffMap.has(`${tableName}-${realIndex}-${titleColIndex}`);
            const titleClass = titleChanged && config.highlightNew ? 'acu-highlight-changed' : '';
            html += `<div class="acu-data-card ${isSelected ? 'acu-card-selected' : ''} ${rowClass}" data-row-key="${rowKey}">
                        ${isPendingDelete ? '<div class="acu-badge-pending">待删除</div>' : ''}
                        <div class="acu-card-header">
                            <input type=\"checkbox\" class=\"acu-card-checkbox\" data-row-key=\"${rowKey}\" ${isSelected ? 'checked' : ''} style=\"${isMultiSelectMode ? 'visibility:visible;' : 'visibility:hidden;'}\">
                            <span class="acu-card-index">${showDefaultIndex ? '#' + (realIndex + 1) : ''}</span>
                            <span class="acu-cell acu-editable-title ${titleClass}" data-key="${tableData.key}" data-tname="${tableName}" data-row="${realIndex}" data-col="${titleColIndex}" data-val="${encodeURIComponent(cardTitle)}" title="点击编辑标题">${cardTitle}</span>
                        </div>
                        <div class="acu-card-body">`;
            let gridHtml = ''; let fullHtml = '';
            row.forEach((cell, cIdx) => {
                if (cIdx > 0 && cIdx !== titleColIndex) {
                    const headerName = headers[cIdx - 1] || `属性${cIdx}`;
                    const cellStr = String(cell);
                    const displayCell = cellStr.trim();
                    if (displayCell === 'auto_merged') return;
                    const badgeStyle = getBadgeStyle(displayCell);
                    const isCellChanged = currentDiffMap.has(`${tableName}-${realIndex}-${cIdx}`);
                    const cellHighlight = isCellChanged && config.highlightNew ? 'acu-highlight-changed' : '';
                    const dataAttrs = `data-key="${tableData.key}" data-tname="${tableName}" data-row="${realIndex}" data-col="${cIdx}" data-val="${encodeURIComponent(cell)}"`;
                    const contentHtml = badgeStyle ? `<span class="acu-badge ${badgeStyle}">${displayCell}</span>` : displayCell;
                    const charCountHtml = shouldShowCharCount(tableName, headerName) ? charCountBadgeHtml(cell) : '';

                    if (isListMode) {
                         fullHtml += `<div class="acu-cell acu-inline-item ${cellHighlight}" ${dataAttrs}><div class="acu-inline-label">${headerName}</div><div class="acu-inline-value">${contentHtml}</div>${charCountHtml}</div>`;
                    } else {
                         if (codeIdx > 0) {
                             fullHtml += `<div class="acu-cell acu-full-item ${cellHighlight}" ${dataAttrs}><div class="acu-full-label">${headerName}</div><div class="acu-full-value">${displayCell}</div>${charCountHtml}</div>`;
                         } else {
                            if (cellStr.length > 50) {
                                fullHtml += `<div class="acu-cell acu-full-item ${cellHighlight}" ${dataAttrs}><div class="acu-full-label">${headerName}</div><div class="acu-full-value">${displayCell}</div>${charCountHtml}</div>`;
                            }
                            else {
                                gridHtml += `<div class="acu-cell acu-grid-item ${cellHighlight}" ${dataAttrs}><div class="acu-grid-label">${headerName}</div><div class="acu-grid-value">${contentHtml}</div>${charCountHtml}</div>`;
                            }
                         }
                    }
                }
            });
            if (gridHtml) html += `<div class="acu-card-main-grid">${gridHtml}</div>`;
            if (fullHtml) html += `<div class="acu-card-full-area">${fullHtml}</div>`;
            html += `   </div></div>`;
        });
        html += `</div></div>`;
        if (displayPages > 1) {
             html += `<div class="acu-panel-footer"><button class="acu-page-btn" data-page="${currentPage - 1}" ${currentPage===1?'disabled':''}><i class="fa-solid fa-angle-left"></i></button>`;
             const range = [];
             if (displayPages <= 7) { for (let i = 1; i <= displayPages; i++) range.push(i); }
             else { if (currentPage <= 4) range.push(1, 2, 3, 4, 5, '...', displayPages); else if (currentPage >= displayPages - 3) range.push(1, '...', displayPages - 4, displayPages - 3, displayPages - 2, displayPages - 1, displayPages); else range.push(1, '...', currentPage - 1, currentPage, currentPage + 1, '...', displayPages); }
             range.forEach(p => { if (p === '...') html += `<span class="acu-page-info">...</span>`; else html += `<button class="acu-page-btn ${p === currentPage ? 'active' : ''}" data-page="${p}">${p}</button>`; });
             html += `<button class="acu-page-btn" data-page="${currentPage + 1}" ${currentPage===displayPages?'disabled':''}><i class="fa-solid fa-angle-right"></i></button></div>`;
        }
        return html;
    };

    const closePanel = () => {
        const { $ } = getCore();
        if (!$) return;

        const $chat = $('#chat');
        const config = getConfig();
        const currentScroll = $chat.length ? $chat.scrollTop() : 0;

        $('#acu-data-area').removeClass('visible');
        isMultiSelectMode = false;
        selectedRows.clear();
        pendingDeletes.clear();
        if (typeof updateDynamicActionButton === 'function') updateDynamicActionButton();
        $('.acu-nav-btn').removeClass('active');
        saveActiveTabState(null);

        if ($chat.length) {
            setTimeout(() => {
                 $chat.scrollTop(currentScroll);
            }, 10);
        }
    };

    const bindEvents = (tables) => {
        const { $ } = getCore();
        const stopSelectors = '.acu-data-display, .acu-nav-container, .acu-wrapper, .acu-edit-overlay, .acu-quick-view-overlay, .acu-cell-menu';
        $('body').off('wheel touchstart touchmove touchend click', stopSelectors).on('wheel touchstart touchmove touchend click', stopSelectors, function(e) {
            e.stopPropagation();
        });

        $('body').off('click.acu_autoclose').on('click.acu_autoclose', function(e) {
            if (isEditingOrder) return;

            if (!$('#acu-data-area').hasClass('visible')) return;

            const $target = $(e.target);

            if ($target.closest('.acu-wrapper').length) return;

            if ($target.closest('.acu-cell-menu').length) return;
            if ($target.closest('.acu-edit-overlay').length) return;
            if ($target.closest('.acu-popup-overlay').length) return;
            if ($target.closest('.acu-quick-view-overlay').length) return;

            if ($target.closest('#send_textarea, #send_but, #send_form, .bottom_bar_container').length) return;
            if ($target.is('input, textarea') || $target.prop('isContentEditable')) return;

            closePanel();
        });

        const switchTab = (tableName) => {
            isMultiSelectMode = false;
            selectedRows.clear();
            pendingDeletes.clear();
            currentPage = 1;
            currentSearchTerm = '';
            globalScrollTop = 0;

            if (tableName === TAB_DASHBOARD) {
                $('#acu-data-area').html(renderDashboard(tables)).addClass('visible');
                const h = getTableHeights()[TAB_DASHBOARD];
                $('#acu-data-area').css({height: h ? h + 'px' : '60vh', maxHeight: '95vh'});
                bindDataAreaEvents();
            } else if (tables[tableName]) {
                $('#acu-data-area').html(renderTableContent(tables[tableName], tableName)).addClass('visible');
                const h = getTableHeights()[tableName];
                $('#acu-data-area').css({height: h ? h + 'px' : '60vh', maxHeight: '95vh'});
                bindDataAreaEvents();
            }
            $('.acu-nav-btn').removeClass('active');
            $(`.acu-nav-btn[data-table="${tableName}"]`).addClass('active');
            saveActiveTabState(tableName);
            bindDataAreaEvents();
          };

        $('.acu-nav-btn').off('click').on('click', function(e) {
            e.stopPropagation();
            dbgNav++; acuDbgHud();
            if (isEditingOrder) return;
            const tableName = $(this).data('table');
            if ($(this).hasClass('active')) { closePanel(); } else { switchTab(tableName); }
        });

        const bindDynamicContentEvents = () => {
            // 仪表盘数据格子右键菜单（编辑 / 删除）
            $('.acu-dash-data-item').off('contextmenu.acu_dash').on('contextmenu.acu_dash', function(e) {
                e.preventDefault();
                e.stopPropagation();
                showDashboardItemMenu(e, this);
            });
            $('.acu-cell').off('click').on('click', function(e) { if(isMultiSelectMode) return; e.stopPropagation(); showCellMenu(e, this); });
             $('.acu-dash-interactive').off('click').on('click', function(e) {
                if ($(e.target).closest('.acu-dash-insert-btn').length) return;
                e.stopPropagation();
                const tableName = $(this).data('tname');
                const rowIdx = $(this).data('row'); const colIdx = $(this).data('col');
                if (tableName && tables[tableName]) {
                     const table = tables[tableName];
                     const row = table.rows[rowIdx];
                     if (row) showQuickView(row, table.headers, tableName, colIdx, rowIdx);
                }
            });
            $('.acu-dash-insert-btn').off('mousedown.acu_insert click.acu_insert');
            $('body').off('mousedown.acu_insert click.acu_insert', '.acu-dash-insert-btn');
            $('body').on('mousedown.acu_insert', '.acu-dash-insert-btn', function(e) {
                e.preventDefault();
                e.stopPropagation();
            });
            $('body').on('click.acu_insert', '.acu-dash-insert-btn', function(e) {
                e.preventDefault();
                e.stopPropagation();
                let text = '';
                try { text = decodeURIComponent($(this).attr('data-insert') || ''); } catch (err) { text = ''; }
                if (!text) return;
                insertTextAtInputCursor(text);
            });
            $('.acu-tab-btn').off('click').on('click', function(e) {
                 e.stopPropagation();

                 const $container = $(this).closest('.acu-dash-card');
                 const index = $(this).index();

                 $container.find('.acu-tab-btn').removeClass('active');
                 $(this).addClass('active');

                 const $panes = $container.find('.acu-tab-pane');
                 $panes.removeClass('active');
                 if ($panes.length > index) {
                     $panes.eq(index).addClass('active');
                 }
            });
            $('.acu-page-btn').off('click').on('click', function(e) {
                e.stopPropagation();
                if ($(this).hasClass('disabled') || $(this).attr('disabled') || $(this).hasClass('active')) return;
                const p = parseInt($(this).data('page'));
                if (!p) return;
                currentPage = p;
                globalScrollTop = 0;
                const tableName = $('.acu-nav-btn.active').data('table');
                if (tableName && tables[tableName]) {
                    $('#acu-data-area').html(renderTableContent(tables[tableName], tableName));
                    bindDataAreaEvents();
                }
            });
        };

        const bindDataAreaEvents = () => {
            $('#acu-btn-close').off('click').on('click', function(e) { e.stopPropagation(); closePanel(); });

            $('#acu-btn-multiselect').off('click').on('click', function(e) {
                e.stopPropagation();
                isMultiSelectMode = true;
                const tableName = $('.acu-nav-btn.active').data('table');
                if (tableName && tables[tableName]) {
                    $('#acu-data-area').html(renderTableContent(tables[tableName], tableName));
                    bindDataAreaEvents();
                }
            });

            $('#acu-btn-exit-multiselect').off('click').on('click', function(e) {
                e.stopPropagation();
                isMultiSelectMode = false;
                const tableName = $('.acu-nav-btn.active').data('table');

                Array.from(selectedRows.values()).forEach(item => {
                    if (item.tableName === tableName) {
                        pendingDeletes.delete(`${tableName}-row-${item.rowIndex}`);
                    }
                });

                selectedRows.clear();
                updateDynamicActionButton();
                if (tableName && tables[tableName]) {
                    $('#acu-data-area').html(renderTableContent(tables[tableName], tableName));
                    bindDataAreaEvents();
                }
            });

            $('.acu-data-card').off('click').on('click', function(e) {
                if (isMultiSelectMode) {
                    if (!$(e.target).is('.acu-card-checkbox')) {
                        const $cb = $(this).find('.acu-card-checkbox');
                        $cb.prop('checked', !$cb.prop('checked')).trigger('change');
                    }
                }
            });
            $('.acu-card-checkbox').off('change').on('change', function(e) {
                e.stopPropagation();
                const rowKey = $(this).data('row-key');
                const tableName = $('.acu-nav-btn.active').data('table');
                const $card = $(this).closest('.acu-data-card');
                const rowIndex = parseInt($card.find('.acu-editable-title').data('row'));
                const key = $card.find('.acu-editable-title').data('key');
                const delKey = `${tableName}-row-${rowIndex}`;

                if ($(this).is(':checked')) {
                    selectedRows.set(rowKey, { tableName, rowIndex, key });
                    $card.addClass('acu-card-selected');
                    pendingDeletes.add(delKey);
                    if ($card.find('.acu-badge-pending').length === 0) {
                        $card.prepend('<div class="acu-badge-pending">待删除</div>');
                    }
                } else {
                    selectedRows.delete(rowKey);
                    $card.removeClass('acu-card-selected');
                    pendingDeletes.delete(delKey);
                    $card.find('.acu-badge-pending').remove();
                }

                // 只更新头部的选中计数和按钮状态，不重新渲染整个表格
                const selectedCount = Array.from(selectedRows.values()).filter(s => s.tableName === tableName).length;
                const isBatchMode = isMultiSelectMode && selectedCount > 0;

                // 更新标题中的选中计数
                const $title = $('.acu-panel-title');
                $title.find('span[style*="margin-left:10px"]').remove();
                if (isBatchMode) {
                    $title.append(`<span style="margin-left:10px; font-size:12px; color:var(--acu-highlight); background:var(--acu-highlight-bg); padding:2px 8px; border-radius:4px;">已选 ${selectedCount}</span>`);
                }

                updateDynamicActionButton();
            });

            $('#acu-btn-search-toggle').off('click').on('click', function(e) {
                e.stopPropagation();
                $(this).hide();
                $('#acu-search-input').show().focus();
            });

            $('#acu-search-input').off('blur').on('blur', function() {
                 if (!$(this).val()) {
                     $(this).hide();
                     $('#acu-btn-search-toggle').show();
                 }
            });

            let isComposing = false;
            $('.acu-search-input').off('compositionstart').on('compositionstart', function() {
                isComposing = true;
            });
            $('.acu-search-input').off('compositionend').on('compositionend', function() {
                isComposing = false;
                $(this).trigger('input');
            });
            $('.acu-search-input').off('input').on('input', function() {
                if (isComposing) return;
                currentSearchTerm = $(this).val().toLowerCase();
                currentPage = 1;
                globalScrollTop = 0;
                 const tableName = $('.acu-nav-btn.active').data('table');
                if (tableName && tables[tableName]) {
                     const fullHtml = renderTableContent(tables[tableName], tableName);
                     const $temp = $('<div>').html(fullHtml);

                     $('.acu-panel-content').html($temp.find('.acu-panel-content').html());
                     $('.acu-panel-title').html($temp.find('.acu-panel-title').html());

                     bindDynamicContentEvents(); bindScrollFade($('.acu-panel-content, .acu-dash-container, .acu-dash-npc-grid'));
               }
             });

            $('.acu-height-drag-handle').off('pointerdown').on('pointerdown', function(e) {
                if (e.button !== 0) return;
                e.preventDefault(); e.stopPropagation();
                const handle = this;
                handle.setPointerCapture(e.pointerId);
                $(handle).addClass('active');
                const $panel = $('#acu-data-area');
                const startHeight = $panel.height();
                const startY = e.clientY;
                const tableName = $(handle).data('table');

                const onMove = function(moveE) {
                    const dy = moveE.clientY - startY;
                    let newHeight = startHeight - dy;
                    if (newHeight < 200) newHeight = 200;
                    if (newHeight > 1500) newHeight = 1500;
                    $panel.css('height', newHeight + 'px');
                };

                const onEnd = function(upE) {
                    $(handle).removeClass('active');
                    try { handle.releasePointerCapture(upE.pointerId); } catch(err){}
                    handle.removeEventListener('pointermove', onMove);
                    handle.removeEventListener('pointerup', onEnd);
                    handle.removeEventListener('pointercancel', onEnd);
                    if (tableName) {
                         const h = parseInt($panel.css('height'));
                         const heights = getTableHeights();
                         heights[tableName] = h;
                         saveTableHeights(heights);
                    }
                };

                handle.addEventListener('pointermove', onMove);
                handle.addEventListener('pointerup', onEnd);
                handle.addEventListener('pointercancel', onEnd);
            });

            $('.acu-panel-header').off('dblclick').on('dblclick', function(e) {
                if ($(e.target).closest('button, input, .acu-height-drag-handle, .acu-search-wrapper').length) return;
                e.preventDefault(); e.stopPropagation();

                const activeBtn = $('.acu-nav-btn.active');
                const tableName = activeBtn.data('table');

                if (tableName) {
                     const heights = getTableHeights();
                     delete heights[tableName];
                     saveTableHeights(heights);
                     if (window.toastr) window.toastr.info('已重置为默认高度');

                     if (tableName === TAB_DASHBOARD) {
                         $('#acu-data-area').css({height: '60vh', maxHeight: '95vh'});
                     } else {
                         $('#acu-data-area').css({height: '60vh', maxHeight: '95vh'});
                     }
                }
            });

            $('#acu-btn-switch-style').off('click').on('click', function(e) {
                e.preventDefault(); e.stopPropagation();
                const tableName = $(this).data('table');
                const styles = getTableStyles();
                const current = styles[tableName] || 'list';
                styles[tableName] = current === 'grid' ? 'list' : 'grid';
                saveTableStyles(styles);

                 if (tableName && tables[tableName]) {
                     const fullHtml = renderTableContent(tables[tableName], tableName);
                     const $temp = $('<div>').html(fullHtml);
                     $('.acu-panel-content').html($temp.find('.acu-panel-content').html());
                     $('.acu-panel-header').replaceWith($temp.find('.acu-panel-header'));
                     bindDataAreaEvents();
               }
            });

            $('#acu-btn-refresh, #acu-btn-refresh-emb').off('click').on('click', async (e) => {
                e.stopPropagation();
                if (pendingDeletes.size > 0) {
                    const api = getCore().getDB();
                    if (!api || !api.deleteRow) return;
                    const group = {};
                    for (const k of pendingDeletes) {
                        const parts = k.split('-row-');
                        if (parts.length === 2) {
                            if (!group[parts[0]]) group[parts[0]] = [];
                            group[parts[0]].push(parseInt(parts[1]));
                        }
                    }
                    for (const t in group) {
                        const rows = group[t].sort((a,b) => b - a);
                        for (const r of rows) await api.deleteRow(t, r + 1);
                    }
                    pendingDeletes.clear();
                    isMultiSelectMode = false;
                    selectedRows.clear();
                    if (window.toastr) window.toastr.success('删除成功');
                    cachedTableData = null;
                    renderInterface(true);
                } else {
                    cachedTableData = null; const _d = getTableData(true); if(_d) saveSnapshot(_d); currentDiffMap.clear(); renderInterface(true); if (window.toastr) window.toastr.info('已刷新');
                }
            });

            $('#acu-btn-dash-edit, #acu-btn-dash-edit-emb').off('click').on('click', (e) => { e.stopPropagation(); isDashEditing = !isDashEditing; renderInterface(false); });
            $('.acu-slot-setting-btn').off('click').on('click', function(e) { e.stopPropagation(); showDashSlotSettings($(this).data('slot')); });


              bindDynamicContentEvents(); bindScrollFade($('.acu-panel-content, .acu-dash-container, .acu-dash-npc-grid'));
            updateDynamicActionButton();
        };

        const toggleUI = () => { isCollapsed = !isCollapsed; localStorage.setItem(STORAGE_KEY_UI_COLLAPSE, isCollapsed); renderInterface(false); };
        $('#acu-btn-toggle').off('click').on('click', (e) => { e.stopPropagation(); if (isEditingOrder) return; toggleUI(); });
        // 收起状态下也仅由右上角的展开/收起按钮切换，点击导航条空白处不触发

        $('#acu-btn-settings').off('click').on('click', (e) => {
            e.stopPropagation();
            if (isEditingOrder) return;
            try {
                showSettingsModal();
            } catch (err) {
                console.error('设置面板打开失败:', err);
                if (window.toastr) window.toastr.error('设置面板打开失败');
            }
        });
        $('#acu-btn-cancel-mode').off('click').on('click', (e) => { e.stopPropagation(); isEditingOrder = false; renderInterface(false); });
        $('#acu-btn-save-mode').off('click').on('click', (e) => { e.stopPropagation(); toggleOrderEditMode(); });
        $('#acu-btn-open-db').off('click').on('click', async function(e) {
            e.preventDefault(); e.stopPropagation();
            if (isEditingOrder) return;
            const api = getCore().getDB();
            if (api && api.openSettings) {
                await api.openSettings();
            } else if (window.toastr) {
                window.toastr.error('无法调用数据库设置接口');
            }
        });
        $('#acu-btn-open-visualizer').off('click').on('click', async function(e) {
            e.preventDefault(); e.stopPropagation();
            if (isEditingOrder) return;
            const api = getCore().getDB();
            if (api && api.openVisualizer) {
                api.openVisualizer();
            } else if (window.toastr) {
                window.toastr.error('无法调用表格编辑器接口');
            }
        });
        $('.acu-manual-btn').off('click').on('click', async function(e) {
            e.preventDefault(); e.stopPropagation();
            if (isEditingOrder) return;
            const btnId = $(this).data('manual-id');
            await runManualButton(btnId, this);
        });
        $('#acu-btn-manual-config').off('click').on('click', function(e) {
            e.preventDefault(); e.stopPropagation();
            if (isEditingOrder) return;
            try { showManualButtonsManager(); }
            catch (err) { console.error('打开手动按钮管理失败:', err); if (window.toastr) window.toastr.error('打开手动按钮管理失败'); }
        });
        $('#send_but').off('click.acu_opt_hide').on('click.acu_opt_hide', function() {
             hideOptionsUntilUpdate = true;
             $('.acu-embedded-options-container').hide();
        });
        $('#send_textarea').off('keydown.acu_opt_hide').on('keydown.acu_opt_hide', function(e) {
             if (e.key === 'Enter' && !e.shiftKey) {
                 hideOptionsUntilUpdate = true;
                 $('.acu-embedded-options-container').hide();
             }
        });

        $('.acu-opt-btn').on('click', function(e) {
             e.preventDefault(); e.stopPropagation();
             $(this).blur();
             const val = decodeURIComponent($(this).data('val'));
             const config = getConfig();

             let win = window.parent || window;
             let parentDoc = win.document;
             let ta = parentDoc.getElementById('send_textarea');

             if(ta) {
                 ta.value = (ta.value || '') + val;
                 ta.dispatchEvent(new Event('input', { bubbles: true }));
                 ta.dispatchEvent(new Event('change', { bubbles: true }));
                 if (!config.clickOptionToAutoSend) ta.focus();

                 if (config.clickOptionToAutoSend) {
                     hideOptionsUntilUpdate = true;
                     $('.acu-embedded-options-container').hide();


                     const sendBtn = parentDoc.getElementById('send_but');
                     if(sendBtn) sendBtn.click();
                 }
             }
        });

        // 安裝/更新捕獲階段委派（每個 document 只裝一次；dispatcher 每次 bindEvents 更新為最新閉包）
        try {
            const _wEl = $('.acu-wrapper')[0] || $('#chat')[0] || (document.body || null);
            const _docs = [];
            try { _docs.push(document); } catch (e) {}
            try { if (_wEl && _wEl.ownerDocument) _docs.push(_wEl.ownerDocument); } catch (e) {}
            try { if (window.parent && window.parent.document) _docs.push(window.parent.document); } catch (e) {}
            _docs.forEach(function (d) { try { installCaptureDelegation(d); } catch (e) {} });
        } catch (e) {}
        captureDispatch = function (ev) {
            try {
                const t = ev.target;
                if (!t || !t.closest) return;
                if (ev.type === 'contextmenu') {
                    const di = t.closest('.acu-dash-data-item');
                    if (di) { ev.preventDefault(); ev.stopPropagation(); dbgCtx++; acuDbgHud(); showDashboardItemMenu(ev, di); }
                    return;
                }
                if (ev.type === 'click') {
                    if (t.closest('.acu-ball-dock')) return; // 球 dock 交給原本邏輯
                    const tabBtn = t.closest('.acu-tab-btn');
                    if (tabBtn && !t.closest('.acu-slot-setting-btn')) {
                        // 與 bindDynamicContentEvents 的 .acu-tab-btn handler 相同（DOM 被重繪、直接綁定遺失時兜底）
                        ev.stopPropagation();
                        const $container = $(tabBtn).closest('.acu-dash-card');
                        const index = $(tabBtn).index();
                        $container.find('.acu-tab-btn').removeClass('active');
                        $(tabBtn).addClass('active');
                        const $panes = $container.find('.acu-tab-pane');
                        $panes.removeClass('active');
                        if ($panes.length > index) $panes.eq(index).addClass('active');
                        return;
                    }
                    if (isEditingOrder) return;
                    const nav = t.closest('.acu-nav-btn[data-table]');
                    if (nav) {
                        ev.stopPropagation();
                        dbgNav++; acuDbgHud();
                        const name = $(nav).data('table');
                        if (!name) return;
                        if ($(nav).hasClass('active')) closePanel(); else switchTab(name);
                        return;
                    }
                    if (isMultiSelectMode) return;
                    const inter = t.closest('.acu-dash-interactive');
                    if (inter) {
                        if (t.closest('.acu-dash-insert-btn')) return;
                        ev.stopPropagation();
                        dbgCell++; acuDbgHud();
                        const tn = $(inter).data('tname'), r = $(inter).data('row'), c = $(inter).data('col');
                        if (tn && tables[tn]) { const row = tables[tn].rows[r]; if (row) showQuickView(row, tables[tn].headers, tn, c, r); }
                        return;
                    }
                    const cell = t.closest('.acu-cell');
                    if (cell) { ev.stopPropagation(); dbgCell++; acuDbgHud(); showCellMenu(ev, cell); return; }
                }
            } catch (e) { console.error('[ACU UI] capture dispatch error:', e); }
        };

        bindDataAreaEvents();
    };

    const showQuickView = (row, headers, tableName, titleColIdx, rowIdx) => {
        const { $ } = getCore();
        const config = getConfig();
        $('.acu-quick-view-overlay').remove();
        const codeIdx = headers.findIndex(h => h && (String(h).includes('编码') || String(h).includes('索引')));
        const savedStyles = getTableStyles();
        const currentStyle = savedStyles[tableName] || 'list';
        let colorVal = HIGHLIGHT_COLORS[config.highlightColor];
        if (!colorVal && config.highlightColor && String(config.highlightColor).startsWith('#')) {
            colorVal = { main: config.highlightColor };
        }
        colorVal = colorVal || HIGHLIGHT_COLORS.orange;

        let gridHtml = ''; let fullHtml = '';
        row.forEach((cell, cIdx) => {
             if (cIdx > 0) {
                const headerName = headers[cIdx] || `属性${cIdx}`;
                const cellStr = String(cell);
                const displayCell = cellStr.trim();
                if (displayCell === 'auto_merged') return;
                const badgeStyle = getBadgeStyle(displayCell);
                const contentHtml = badgeStyle ? `<span class="acu-badge ${badgeStyle}">${displayCell}</span>` : displayCell;
                const changed = dashChangesEnabled() && rowIdx !== undefined && rowIdx !== null && cellTouched(tableName, rowIdx, cIdx);
                const changedClass = changed ? ' acu-dash-changed' : '';
                const insertBtn = dashInsertBtn(toPlainInsertText(displayCell));
                const charCountHtml = shouldShowCharCount(tableName, headerName) ? charCountBadgeHtml(cell) : '';

                if (currentStyle === 'list' || codeIdx > 0) {
                     fullHtml += `<div class="acu-qv-row"><div class="acu-cell acu-inline-item acu-qv-editable${changedClass}" data-tname="${tableName}" data-row="${rowIdx}" data-col="${cIdx}" style="cursor:default"><div class="acu-inline-label">${headerName}</div><div class="acu-inline-value">${contentHtml}</div>${charCountHtml}</div>${insertBtn}</div>`;
                } else {
                     if (cellStr.length > 50) {
                        fullHtml += `<div class="acu-qv-row"><div class="acu-cell acu-full-item acu-qv-editable${changedClass}" data-tname="${tableName}" data-row="${rowIdx}" data-col="${cIdx}" style="cursor:default"><div class="acu-full-label">${headerName}</div><div class="acu-full-value">${displayCell}</div>${charCountHtml}</div>${insertBtn}</div>`;
                     } else {
                        gridHtml += `<div class="acu-qv-row"><div class="acu-cell acu-grid-item acu-qv-editable${changedClass}" data-tname="${tableName}" data-row="${rowIdx}" data-col="${cIdx}" style="cursor:default"><div class="acu-grid-label">${headerName}</div><div class="acu-grid-value">${contentHtml}</div>${charCountHtml}</div>${insertBtn}</div>`;
                     }
                }
             }
        });

        const html = `
            <div class="acu-quick-view-overlay">
                <div class="acu-quick-view-card acu-theme-${config.theme}" style="--acu-font-size: ${config.fontSize}px; font-size: ${config.fontSize}px; --acu-highlight:${colorVal.main}; --acu-text-max-height:${config.limitLongText!==false?'80px':'none'}; --acu-text-overflow:${config.limitLongText!==false?'auto':'visible'}">
                     <div class="acu-quick-view-header">
                        <span><i class="fa-solid ${getIconForTableName(tableName)}"></i> ${row[(titleColIdx !== undefined && titleColIdx !== null) ? titleColIdx : 1] || '详情'}</span>
                        <button class="acu-header-btn" id="qv-close"><i class="fa-solid fa-times"></i></button>
                     </div>
                     <div class="acu-quick-view-body">
                          ${gridHtml ? `<div class="acu-card-main-grid">${gridHtml}</div>` : ''}
                          ${fullHtml ? `<div class="acu-card-full-area">${fullHtml}</div>` : ''}
                     </div>
                </div>
            </div>
        `;
        $('body').append(html); bindScrollFade($('.acu-quick-view-body'));
        $('.acu-quick-view-body .acu-qv-editable').off('contextmenu.acu_qv').on('contextmenu.acu_qv', function(e) {
            e.preventDefault(); e.stopPropagation();
            showQuickViewItemMenu(e, this);
        });

        const close = () => $('.acu-quick-view-overlay').remove();
        $('#qv-close').click(close);
        $('.acu-quick-view-overlay').click((e) => {
             if ($(e.target).hasClass('acu-quick-view-overlay')) close();
        });
    };

    const toggleOrderEditMode = () => {
        if (isEditingOrder) {
            const { $ } = getCore();
            const newOrder = [];
            $('.acu-nav-tabs-area .acu-nav-btn').each(function() { const t = $(this).data('table'); if(t && t!==TAB_DASHBOARD) newOrder.push(t); });
            saveTableOrder(newOrder);
            const newActionOrder = [];
            $('.acu-nav-actions-area .acu-action-btn').each(function() { if(this.id) newActionOrder.push(this.id); });
            saveActionOrder(newActionOrder);
            isEditingOrder = false;
        } else {
            isEditingOrder = true;
        }
        renderInterface(false);
    };

    const initSortable = () => {
        const { $ } = getCore();
        let selectedEl = null;

        const setup = (selector) => {
             const $items = $(selector);

             $items.attr('draggable', false);
             $items.css('cursor', 'pointer');

             $items.off('dragstart dragend dragover drop touchstart touchmove touchend click.swap');

             $items.on('click.swap', function(e) {
                 e.preventDefault();
                 e.stopPropagation();

                 const $this = $(this);

                 if (selectedEl === this) {
                     $this.css({ 'border-color': '', 'box-shadow': '', 'transform': '' });
                     selectedEl = null;
                     return;
                 }

                 if (!selectedEl) {

                     selectedEl = this;
                     $this.css({ 'border-color': '#e74c3c', 'box-shadow': '0 0 8px rgba(231, 76, 60, 0.4)', 'transform': 'scale(1.05)' });
                 } else {

                     const $src = $(selectedEl);
                     const $dest = $this;

                     if ($src.parent()[0] === $dest.parent()[0]) {
                        const $siblings = $dest.parent().children();
                        const srcIdx = $siblings.index($src);
                        const targetIdx = $siblings.index($dest);

                        if (srcIdx < targetIdx) {
                            $dest.after($src);
                        } else {
                            $dest.before($src);
                        }
                     }

                     $src.css({ 'border-color': '', 'box-shadow': '', 'transform': '' });
                     selectedEl = null;
                 }
             });
        };

        setup('.acu-nav-tabs-area .acu-nav-btn');
        setup('.acu-nav-actions-area .acu-action-btn');
    };

    const commitCellValue = async (cell, tableKey, tableName, rowIdx, colIdx, newVal) => {
        const { $ } = getCore();
        const $cell = $(cell);
        $cell.attr('data-val', encodeURIComponent(newVal));
        $cell.data('val', encodeURIComponent(newVal));

        let $displayTarget = $cell;
        if ($cell.hasClass('acu-grid-item')) $displayTarget = $cell.find('.acu-grid-value');
        else if ($cell.hasClass('acu-full-item')) $displayTarget = $cell.find('.acu-full-value');
        else if ($cell.hasClass('acu-inline-item')) $displayTarget = $cell.find('.acu-inline-value');
        else if ($cell.hasClass('acu-editable-title')) $displayTarget = $cell;

        const badgeStyle = getBadgeStyle(newVal);
        if (badgeStyle && !$cell.hasClass('acu-editable-title')) {
            $displayTarget.html(`<span class="acu-badge ${badgeStyle}">${newVal}</span>`);
        } else {
            $displayTarget.text(newVal);
        }

        if ($cell.hasClass('acu-cell') && shouldShowCharCount(tableName, $cell.find('.acu-inline-label, .acu-full-label, .acu-grid-label').first().text())) {
            const $fresh = $(charCountBadgeHtml(newVal));
            const $badge = $cell.children('.acu-cell-char-count');
            if ($badge.length) $badge.replaceWith($fresh);
            else $fresh.appendTo($cell);
        }
        $cell.addClass('acu-highlight-changed');

        const rawData = getTableData();
        if (rawData && rawData[tableKey]?.content[rowIdx + 1]) {
            rawData[tableKey].content[rowIdx + 1][colIdx] = newVal;
            return saveDataToDatabase(rawData, true, false, {
                type: 'cell_edit',
                tableName: tableName,
                rowIndex: rowIdx,
                colIndex: colIdx,
                newValue: newVal
            });
        }
        return false;
    };

    const showCellHistoryDialog = (entries, onPick) => {
        const { $ } = getCore();
        const config = getConfig();
        const items = entries.map((item, index) => {
            const when = new Date(item.timestamp).toLocaleString();
            const preview = item.value === '' ? '（空）' : escapeHtml(item.value);
            return `<button type="button" class="acu-history-item" data-index="${index}"><span class="acu-history-time">${escapeHtml(when)}</span><span class="acu-history-value">${preview}</span></button>`;
        }).join('');
        const dialog = $(`
            <div class="acu-edit-overlay">
                <div class="acu-edit-dialog acu-history-dialog acu-theme-${config.theme}">
                    <div class="acu-edit-title">以前的内容</div>
                    <div class="acu-settings-content">
                        <p class="acu-history-hint">点一条就写回这一格。每一格最多留 ${MAX_CELL_HISTORY} 条，只保存在这台浏览器。</p>
                        <div class="acu-history-list">${items}</div>
                    </div>
                    <div class="acu-dialog-btns">
                        <button class="acu-dialog-btn" id="dlg-history-close"><i class="fa-solid fa-times"></i> 关闭</button>
                    </div>
                </div>
            </div>
        `);
        $('body').append(dialog);
        const closeDialog = () => dialog.remove();
        dialog.find('#dlg-history-close').click(closeDialog);
        dialog.on('click', function (e) { if ($(e.target).hasClass('acu-edit-overlay')) closeDialog(); });
        dialog.find('.acu-history-item').on('click', function () {
            const picked = entries[parseInt($(this).attr('data-index'), 10)];
            dialog.find('.acu-history-item').prop('disabled', true);
            closeDialog();
            if (picked) onPick(picked.value);
        });
    };

    const showCellMenu = (e, cell) => {
        const { $ } = getCore();
        dbgCell++; acuDbgHud();
        $('.acu-cell-menu, .acu-menu-backdrop').remove();
        const backdrop = $('<div class="acu-menu-backdrop"></div>');
        $('body').append(backdrop);
        const rowIdx = parseInt($(cell).data('row'));
        const colIdx = parseInt($(cell).data('col'));
        const tableKey = $(cell).data('key');
        const tableName = $(cell).data('tname');
        const content = decodeURIComponent($(cell).data('val'));
        const config = getConfig();
        const deleteKey = `${tableName}-row-${rowIdx}`;
        const cellHistory = getCellHistoryForCell(tableName, rowIdx, colIdx);

        const menu = $(`
            <div class="acu-cell-menu acu-theme-${config.theme}">
                <div class="acu-cell-menu-item" id="act-edit"><i class="fa-solid fa-pen"></i> 编辑内容</div>
                ${cellHistory.length ? `<div class="acu-cell-menu-item" id="act-history"><i class="fa-solid fa-undo"></i> 以前的内容 (${cellHistory.length})</div>` : ''}
                <div class="acu-cell-menu-item" id="act-edit-card"><i class="fa-solid fa-edit"></i> 整体编辑</div>
                <div class="acu-cell-menu-item" id="act-insert" style="color:#2980b9"><i class="fa-solid fa-plus"></i> 插入新行</div>
                ${pendingDeletes.has(`${tableName}-row-${rowIdx}`) ? `<div class="acu-cell-menu-item" id="act-restore" style="color:#27ae60;"><i class="fa-solid fa-undo"></i> 恢复整行</div>` : `<div class="acu-cell-menu-item" id="act-delete"><i class="fa-solid fa-trash"></i> 删除整行</div>`}
                <div class="acu-cell-menu-item" id="act-close"><i class="fa-solid fa-times"></i> 关闭菜单</div>
            </div>
        `);
        $('body').append(menu);
        const mWidth = menu.outerWidth();
        const mHeight = menu.outerHeight();
        const winWidth = $(window).width();
        const winHeight = $(window).height();

        let left = e.clientX + 5;
        let top = e.clientY + 5;

        if (left + mWidth > winWidth) {
            left = e.clientX - mWidth - 5;
        }

        if (top + mHeight > winHeight) {
            top = e.clientY - mHeight - 5;
        }

        if (left < 0) left = 0;
        if (top < 0) top = 0;

        menu.css({ top: top + 'px', left: left + 'px' });
        const closeAll = () => { menu.remove(); backdrop.remove(); };
        backdrop.on('click', function(e) { e.stopPropagation(); closeAll(); });
        menu.find('#act-close').click(closeAll);



        menu.find('#act-delete').click(() => {
            closeAll();
            pendingDeletes.add(deleteKey);
            const $card = $(`.acu-data-card[data-row-key="${tableName}-${rowIdx}"]`);
            if ($card.length && $card.find('.acu-badge-pending').length === 0) {
                $card.prepend('<div class="acu-badge-pending">待删除</div>');
            }
            updateDynamicActionButton();
        });
        menu.find('#act-restore').click(() => {
            closeAll();
            pendingDeletes.delete(deleteKey);
            const $card = $(`.acu-data-card[data-row-key="${tableName}-${rowIdx}"]`);
            $card.find('.acu-badge-pending').remove();
            updateDynamicActionButton();
        });

        menu.find('#act-edit').click(() => {
            closeAll();
            showEditDialog(content, async (newVal) => {
                if (String(content) === String(newVal)) return;
                const saved = await commitCellValue(cell, tableKey, tableName, rowIdx, colIdx, newVal);
                if (saved) {
                    rememberCellValue(tableName, rowIdx, colIdx, content, true);
                    commitCellHistory();
                }
            });
        });
        menu.find('#act-history').click(() => {
            closeAll();
            showCellHistoryDialog(cellHistory, async (oldVal) => {
                if (String(content) === String(oldVal)) return;
                const saved = await commitCellValue(cell, tableKey, tableName, rowIdx, colIdx, oldVal);
                if (saved) {
                    rememberCellValue(tableName, rowIdx, colIdx, content, true);
                    commitCellHistory();
                }
            });
        });
        menu.find('#act-insert').click(async () => {
            closeAll();
            const rawData = getTableData();
            if (rawData && rawData[tableKey]?.content) {
                const sheet = rawData[tableKey];
                const colCount = sheet.content[0] ? sheet.content[0].length : 2;
                const newRow = new Array(colCount).fill('');
                if (colCount > 0) newRow[0] = String(sheet.content.length);
                sheet.content.splice(rowIdx + 2, 0, newRow);
                if (window.toastr) window.toastr.info('正在插入新行...');
                await saveDataToDatabase(rawData, false, true);
            }
        });

        menu.find('#act-edit-card').click(() => {
            closeAll();
            const rawData = getTableData();
            if (rawData && rawData[tableKey]) {
                const headers = rawData[tableKey].content[0];
                const row = rawData[tableKey].content[rowIdx + 1];
                if (row) {
                    showCardEditModal(row, headers, tableName, rowIdx, tableKey);
                }
            }
        });
    };

    const showDashboardItemMenu = (e, itemEl) => {
        const { $ } = getCore();
        dbgCtx++; acuDbgHud();
        $('.acu-cell-menu, .acu-menu-backdrop').remove();
        const backdrop = $('<div class="acu-menu-backdrop"></div>');
        $('body').append(backdrop);
        const config = getConfig();

        const $item = $(itemEl);
        const tname = $item.data('tname');
        const rowIdx = parseInt($item.data('row'));
        const colIdx = parseInt($item.data('col'));
        if (!tname || isNaN(rowIdx) || isNaN(colIdx)) { backdrop.remove(); return; }

        // 仅「卡片展示」(kv) 的单元格在右键菜单中提供「编辑」；「表格总览」(capsule) 不需要
        const isKvCard = $item.hasClass('acu-dash-stat-row');
        const editMenuItem = isKvCard
            ? '<div class="acu-cell-menu-item" id="dash-act-edit"><i class="fa-solid fa-pen"></i> 编辑</div>'
            : '';
        const menu = $('<div class="acu-cell-menu acu-theme-' + config.theme + '">' +
            editMenuItem +
            '<div class="acu-cell-menu-item" id="dash-act-delete"><i class="fa-solid fa-trash"></i> 删除</div>' +
            '</div>');
        $('body').append(menu);
        const mWidth = menu.outerWidth();
        const mHeight = menu.outerHeight();
        const winWidth = $(window).width();
        const winHeight = $(window).height();

        let left = e.clientX + 5;
        let top = e.clientY + 5;
        if (left + mWidth > winWidth) left = e.clientX - mWidth - 5;
        if (top + mHeight > winHeight) top = e.clientY - mHeight - 5;
        if (left < 0) left = 0;
        if (top < 0) top = 0;
        menu.css({ top: top + 'px', left: left + 'px' });

        const closeAll = () => { menu.remove(); backdrop.remove(); };
        backdrop.on('click', function (ev) { ev.stopPropagation(); closeAll(); });

        menu.find('#dash-act-delete').click(async () => {
            closeAll();
            if (!confirm('确定要删除此项吗？（会删除该行数据）')) return;
            const api = getCore().getDB();
            if (!api || !api.deleteRow) return;
            await api.deleteRow(tname, rowIdx + 1);
            cachedTableData = null;
            if (window.toastr) window.toastr.success('删除成功');
            renderInterface(true);
        });

        if (isKvCard) {
            menu.find('#dash-act-edit').click(() => {
                closeAll();
                const rawData = getTableData();
                const processed = rawData ? processJsonData(rawData) : null;
                const t = processed ? processed[tname] : null;
                if (!t || !t.key) return;
                const sheetId = t.key;
                const row = rawData[sheetId] && rawData[sheetId].content[rowIdx + 1];
                const curVal = row ? row[colIdx] : '';
                const curStr = (curVal === undefined || curVal === null) ? '' : String(curVal);
                showEditDialog(curStr, async (newVal) => {
                    if (curStr === String(newVal)) return;
                    const rd = getTableData();
                    if (!rd || !rd[sheetId] || !rd[sheetId].content[rowIdx + 1]) return;
                    rd[sheetId].content[rowIdx + 1][colIdx] = newVal;
                    const saved = await saveDataToDatabase(rd, false, false, {
                        type: 'cell_edit',
                        tableName: tname,
                        rowIndex: rowIdx,
                        colIndex: colIdx,
                        newValue: newVal
                    });
                    if (saved) {
                        rememberCellValue(tname, rowIdx, colIdx, curVal, true);
                        commitCellHistory();
                        const $vt = $item.find('.acu-dash-stat-val').first();
                        if ($vt.length) $vt.text(newVal);
                    }
                });
            });
        }
    };
    const showQuickViewItemMenu = (e, cellEl) => {
        const { $ } = getCore();
        $('.acu-cell-menu, .acu-menu-backdrop').remove();
        const backdrop = $('<div class="acu-menu-backdrop"></div>');
        $('body').append(backdrop);
        const config = getConfig();

        const $cell = $(cellEl);
        const tname = $cell.data('tname');
        const rowIdx = parseInt($cell.data('row'));
        const colIdx = parseInt($cell.data('col'));
        if (!tname || isNaN(rowIdx) || isNaN(colIdx)) { backdrop.remove(); return; }

        const menu = $('<div class="acu-cell-menu acu-theme-' + config.theme + '">' +
            '<div class="acu-cell-menu-item" id="qv-act-edit"><i class="fa-solid fa-pen"></i> 编辑</div>' +
            '</div>');
        $('body').append(menu);
        const mWidth = menu.outerWidth();
        const mHeight = menu.outerHeight();
        const winWidth = $(window).width();
        const winHeight = $(window).height();

        let left = e.clientX + 5;
        let top = e.clientY + 5;
        if (left + mWidth > winWidth) left = e.clientX - mWidth - 5;
        if (top + mHeight > winHeight) top = e.clientY - mHeight - 5;
        if (left < 0) left = 0;
        if (top < 0) top = 0;
        menu.css({ top: top + 'px', left: left + 'px' });

        const closeAll = () => { menu.remove(); backdrop.remove(); };
        backdrop.on('click', function (ev) { ev.stopPropagation(); closeAll(); });

        menu.find('#qv-act-edit').click(() => {
            closeAll();
            const rawData = getTableData();
            const processed = rawData ? processJsonData(rawData) : null;
            const t = processed ? processed[tname] : null;
            if (!t || !t.key) return;
            const sheetId = t.key;
            const curVal = (rawData[sheetId] && rawData[sheetId].content[rowIdx + 1]) ? rawData[sheetId].content[rowIdx + 1][colIdx] : '';
            showEditDialog(curVal === undefined ? '' : String(curVal), async (newVal) => {
                if (String(curVal === undefined ? '' : curVal) === String(newVal)) return;
                const rd = getTableData();
                if (!rd || !rd[sheetId] || !rd[sheetId].content[rowIdx + 1]) return;
                rd[sheetId].content[rowIdx + 1][colIdx] = newVal;
                const saved = await saveDataToDatabase(rd, false, false, {
                    type: 'cell_edit',
                    tableName: tname,
                    rowIndex: rowIdx,
                    colIndex: colIdx,
                    newValue: newVal
                });
                if (saved) {
                    rememberCellValue(tname, rowIdx, colIdx, curVal, true);
                    commitCellHistory();
                    const $vt = $cell.find('.acu-inline-value, .acu-full-value, .acu-grid-value').first();
                    if ($vt.length) $vt.text(newVal);
                }
            });
        });
    };
    const showCardEditModal = (row, headers, tableName, rowIndex, tableKey) => {
        const { $ } = getCore();
        const config = getConfig();
        const rawData = getTableData();
        let displayRow = row;
        if (rawData && rawData[tableKey] && rawData[tableKey].content[rowIndex + 1]) {
            displayRow = rawData[tableKey].content[rowIndex + 1];
        }

        const inputsHtml = displayRow.map((cell, idx) => {
            if (idx === 0) return '';
            const headerName = headers[idx] || `Column ${idx}`;
            const val = cell || '';
            return `
                <div class="acu-card-edit-field">
                    <label class="acu-card-edit-label">${headerName}</label>
                    <textarea class="acu-card-edit-input" data-col="${idx}" spellcheck="false">${val}</textarea>
                </div>`;
        }).join('');

        const dialog = $(`
            <div class="acu-edit-overlay">
                <div class="acu-edit-dialog acu-theme-${config.theme}">
                    <div class="acu-edit-title">整体编辑 (#${rowIndex + 1})</div>
                    <div class="acu-settings-content" style="flex:1; overflow-y:auto;">
                        ${inputsHtml}
                    </div>
                     <div class="acu-dialog-btns">
                        <button class="acu-dialog-btn" id="dlg-card-cancel"><i class="fa-solid fa-times"></i> 取消</button>
                        <button class="acu-dialog-btn acu-btn-confirm" id="dlg-card-save" style="color:var(--acu-highlight)"><i class="fa-solid fa-check"></i> 保存</button>
                    </div>
                </div>
            </div>
        `);
        $('body').append(dialog); bindScrollFade(dialog.find('.acu-card-edit-input'));

        dialog.find('textarea').each(function () {
            this.style.height = 'auto';
            this.style.height = (this.scrollHeight + 2) + 'px';
        }).on('input', function () {
            this.style.height = 'auto';
            this.style.height = (this.scrollHeight + 2) + 'px';
        });

        const closeDialog = () => dialog.remove();
        dialog.find('#dlg-card-cancel').click(closeDialog);

        dialog.find('#dlg-card-save').click(async () => {
            const currentData = getTableData();
            if (currentData && currentData[tableKey]) {
                const currentRow = currentData[tableKey].content[rowIndex + 1];
                let hasChanges = false;
                let updateObj = {};
                const previousValues = [];
                dialog.find('textarea').each(function () {
                    const colIdx = parseInt($(this).data('col'));
                    const newVal = $(this).val();
                    if (String(currentRow[colIdx]) !== String(newVal)) {
                        hasChanges = true;
                        previousValues.push({ colIdx, value: currentRow[colIdx] });
                        currentRow[colIdx] = newVal;
                        if (headers[colIdx]) updateObj[headers[colIdx]] = newVal;
                    }
                });
                if (hasChanges) {
                    const saved = await saveDataToDatabase(currentData, false, false, {
                        type: 'row_edit',
                        tableName: tableName,
                        rowIndex: rowIndex,
                        updateObj: updateObj
                    });
                    if (saved) {
                        previousValues.forEach(item => rememberCellValue(tableName, rowIndex, item.colIdx, item.value, true));
                        commitCellHistory();
                    }
                }
            }
            closeDialog();
        });
        dialog.on('click', function(e) { if ($(e.target).hasClass('acu-edit-overlay')) closeDialog(); });
    };

    const showEditDialog = (content, onSave) => {
        const { $ } = getCore();
        const config = getConfig();
        const dialog = $(`
            <div class="acu-edit-overlay">
                <div class="acu-edit-dialog acu-theme-${config.theme}" style="height: 82vh; max-height: 82vh;">
                    <div class="acu-edit-title">编辑单元格内容</div>
                    <textarea class="acu-edit-textarea">${content}</textarea>
                     <div class="acu-dialog-btns">
                        <button class="acu-dialog-btn" id="dlg-cancel"><i class="fa-solid fa-times"></i> 取消</button>
                        <button class="acu-dialog-btn acu-btn-confirm" id="dlg-save"><i class="fa-solid fa-check"></i> 保存</button>
                    </div>
                </div>
            </div>
        `);
        $('body').append(dialog); bindScrollFade(dialog.find('.acu-edit-textarea'));

        const closeDialog = () => dialog.remove();
        dialog.find('#dlg-cancel').click(closeDialog);
        dialog.find('#dlg-save').click(() => { onSave(dialog.find('textarea').val()); closeDialog(); });
        dialog.on('click', function(e) { if ($(e.target).hasClass('acu-edit-overlay')) closeDialog(); });
    };



    const showDashSlotSettings = (slotId) => {
        const { $ } = getCore();
        const config = getConfig();
        const currentDashCfg = getDashConfig() || {};

        const defaults = {
            'slot_1_1': {isEmpty:true}, 'slot_1_2': {isEmpty:true},
            'slot_2_1': {isEmpty:true}, 'slot_2_2': {isEmpty:true},
            'slot_3_1': {isEmpty:true}, 'slot_3_2': {isEmpty:true},
            'slot_4_1': {isEmpty:true}, 'slot_4_2': {isEmpty:true},
            'slot_5_1': {isEmpty:true}, 'slot_5_2': {isEmpty:true},
            'slot_6_1': {isEmpty:true}, 'slot_6_2': {isEmpty:true}
        };
        const currentSlotCfg = { ...defaults[slotId], ...(currentDashCfg[slotId] || {}) };

        const rawData = getTableData();
        const processedTables = rawData ? processJsonData(rawData) : {};
        const tableNames = Object.keys(processedTables);

        let activeTableName = currentSlotCfg.text;
        if (!tableNames.includes(activeTableName)) {
            const fuzzyMatch = tableNames.find(k => k.includes(activeTableName));
            if (fuzzyMatch) activeTableName = fuzzyMatch;
            else activeTableName = '';
        }

        const dialog = $(`
            <div class="acu-edit-overlay">
                <div class="acu-edit-dialog acu-theme-${config.theme}" style="max-width: 400px; height: auto; max-height: 90vh; overflow: hidden;">
                    <div class="acu-edit-title" style="display:flex; justify-content:space-between; align-items:center; padding:15px;">
                        <button id="dlg-slot-reset" style="background:transparent; border:none; color:var(--acu-text-sub); cursor:pointer; font-size:12px; display:flex; align-items:center; gap:4px; padding:5px; border-radius:4px; transition:background 0.2s;">
                            <i class="fa-solid fa-undo"></i> 重置
                        </button>
                        <span style="font-weight:bold;">配置</span>
                        <div style="width:40px;"></div>
                    </div>
                    <div class="acu-settings-content" style="padding: 20px; display: flex; flex-direction: column; gap: 15px; overflow-y:auto;">

                        <div>
                            <label style="font-weight:bold; display:block; margin-bottom:5px;">显示标题</label>
                            <input type="text" id="slot-title" value="${currentSlotCfg.title || ''}" class="acu-card-edit-input">
                        </div>

                        <div>
                            <label style="font-weight:bold; display:block; margin-bottom:5px;">绑定表格</label>
                            <select id="slot-table" class="acu-nice-select" style="width:100%">
                                <option value="" ${!activeTableName ? "selected" : ""}>-- 请选择 --</option>
                                ${tableNames.map(n => `<option value="${n}" ${n === activeTableName ? 'selected' : ''}>${n}</option>`).join('')}
                            </select>
                        </div>

                        <div>
                            <label style="font-weight:bold; display:block; margin-bottom:5px;">展示规则</label>
                            <select id="slot-rule" class="acu-nice-select" style="width:100%">
                                <!-- 2. 重命名列表模式为卡片展示，胶囊模式为表格总览 -->
                                <option value="kv" ${currentSlotCfg.rule === 'kv' ? 'selected' : ''}>卡片展示</option>
                                <option value="capsule" ${currentSlotCfg.rule === 'capsule' ? 'selected' : ''}>表格总览</option>
                            </select>
                        </div>

                        <div id="set-order-area" style="display:none;">
                            <label style="font-weight:bold; display:block; margin-bottom:5px;">显示顺序</label>
                            <select id="slot-sort-order" class="acu-nice-select" style="width:100%">
                                <option value="asc" ${currentSlotCfg.sortOrder !== 'desc' ? 'selected' : ''}>顺序（默认）</option>
                                <option value="desc" ${currentSlotCfg.sortOrder === 'desc' ? 'selected' : ''}>倒序</option>
                            </select>
                        </div>

                        <!-- 3. 卡片展示自定义设置 -->
                        <div id="set-kv-area" style="display:none; flex-direction:column; gap:15px;">
                            <div>
                                <label style="font-weight:bold; display:block; margin-bottom:5px;">选择卡片</label>
                                <select id="slot-kv-card" class="acu-nice-select" style="width:100%"></select>
                            </div>
                            <div>
                                <label style="font-weight:bold; display:block; margin-bottom:5px;">选择展示列 (多选)</label>
                                <div id="slot-kv-cols" style="display:flex; flex-direction:column; gap:5px; max-height:150px; overflow-y:auto; background:var(--acu-input-bg); padding:5px; border-radius:4px; border:1px solid var(--acu-border);"></div>
                            </div>
                        </div>

                        <!-- 4. 表格总览自定义设置 -->
                        <div id="set-cap-area" style="display:none; flex-direction:column; gap:15px;">
                            <div>
                                <label style="font-weight:bold; display:block; margin-bottom:5px;">选择展示列</label>
                                <select id="slot-cap-col" class="acu-nice-select" style="width:100%"></select>
                            </div>
                            <div>
                                <label style="font-weight:bold; display:block; margin-bottom:5px;">卡槽列数</label>
                                <select id="slot-cap-cols-count" class="acu-nice-select" style="width:100%">
                                    <option value="0">自动</option>
                                    <option value="2">2列 (带图标)</option>
                                    <option value="3">3列</option>
                                    <option value="4">4列</option>
                                </select>
                            </div>
                        </div>

                    </div>
                    <div class="acu-dialog-btns">
                        <button class="acu-dialog-btn" id="dlg-slot-cancel"><i class="fa-solid fa-times"></i> 取消</button>
                        <button class="acu-dialog-btn acu-btn-confirm" id="dlg-slot-save"><i class="fa-solid fa-check"></i> 保存</button>
                    </div>
                </div>
            </div>
        `);
        $('body').append(dialog);

        const refreshOptions = () => {
            const tableName = dialog.find('#slot-table').val();
            const rule = dialog.find('#slot-rule').val();

            if (!tableName) {
                dialog.find('#slot-kv-card').empty();
                dialog.find('#slot-kv-cols').empty();
                dialog.find('#slot-cap-col').empty();
                dialog.find('#set-kv-area').hide();
                dialog.find('#set-cap-area').hide();
                dialog.find('#set-order-area').hide();
                return;
            }



            const table = processedTables[tableName];
            if (!table) return;

            const $cardSel = dialog.find('#slot-kv-card');
            const $colsDiv = dialog.find('#slot-kv-cols');
            $cardSel.empty();
            $colsDiv.empty();


            if (table.rows) {
                table.rows.forEach(r => {
                    const txt = r[1] || '未命名';
                    const sel = (currentSlotCfg.card === txt) ? 'selected' : '';
                    $cardSel.append(`<option value="${txt}" ${sel}>${txt}</option>`);
                });
            }

            if (table.headers) {
                table.headers.forEach((h, idx) => {
                    if (idx === 0) return;

                    const finalChecked = (currentSlotCfg.showCols === undefined || (currentSlotCfg.showCols && currentSlotCfg.showCols.includes(idx))) ? 'checked' : '';
                    $colsDiv.append(`
                        <label style="display:flex; align-items:center; gap:8px; font-size:12px;">
                            <input type="checkbox" class="acu-kv-col-check" value="${idx}" ${finalChecked}>
                            <span>${h}</span>
                        </label>
                    `);
                });
            }

            const $capColSel = dialog.find('#slot-cap-col');
            $capColSel.empty();
            dialog.find('#slot-cap-cols-count').val(currentSlotCfg.capCols || 0);
            if (table.headers) {
                table.headers.forEach((h, idx) => {
                    if (idx === 0) return;
                    const isSel = (currentSlotCfg.capCol == idx) ? 'selected' : (idx === 1 && currentSlotCfg.capCol === undefined ? 'selected' : '');
                    $capColSel.append(`<option value="${idx}" ${isSel}>${h}</option>`);
                });
            }

            dialog.find('#slot-sort-order').val(currentSlotCfg.sortOrder === 'desc' ? 'desc' : 'asc');
            dialog.find('#set-order-area').show();

            if (rule === 'kv') {
                dialog.find('#set-kv-area').show();
                dialog.find('#set-cap-area').hide();
            } else {
                dialog.find('#set-kv-area').hide();
                dialog.find('#set-cap-area').show();
            }
        };

        dialog.find('#slot-table').on('change', function() {
            refreshOptions();
            const val = $(this).val();
            if (val) {
                let t = val;
                if (t.endsWith('表')) t = t.slice(0, -1);
                dialog.find('#slot-title').val(t);
            }
        });
        dialog.find('#slot-rule').on('change', refreshOptions);
        refreshOptions();

        const close = () => dialog.remove();
        dialog.find('#dlg-slot-reset').click(() => {
            if(confirm('确定要重置此卡槽吗？')) {
                currentDashCfg[slotId] = { isEmpty: true };
                saveDashConfig(currentDashCfg);
                renderInterface(false);
                close();
            }
        }).hover(function(){$(this).css('background','var(--acu-btn-hover)')}, function(){$(this).css('background','transparent')});

        dialog.find('#dlg-slot-cancel').click(close);

        dialog.find('#dlg-slot-save').click(() => {
            const newTitle = dialog.find('#slot-title').val();
            const newText = dialog.find('#slot-table').val();
            const newRule = dialog.find('#slot-rule').val();

            if (!currentDashCfg[slotId]) currentDashCfg[slotId] = {};
            currentDashCfg[slotId].isEmpty = false;
            currentDashCfg[slotId].title = newTitle;
            currentDashCfg[slotId].text = newText;
            currentDashCfg[slotId].rule = newRule;
            currentDashCfg[slotId].sortOrder = dialog.find('#slot-sort-order').val() === 'desc' ? 'desc' : 'asc';

            if (newRule === 'kv') {
                currentDashCfg[slotId].card = dialog.find('#slot-kv-card').val();
                const selectedCols = [];
                dialog.find('.acu-kv-col-check:checked').each(function() {
                    selectedCols.push(parseInt($(this).val()));
                });
                currentDashCfg[slotId].showCols = selectedCols;
                delete currentDashCfg[slotId].capCol;
            } else {
                currentDashCfg[slotId].capCol = parseInt(dialog.find('#slot-cap-col').val());
                currentDashCfg[slotId].capCols = parseInt(dialog.find('#slot-cap-cols-count').val());
                 delete currentDashCfg[slotId].card;
                 delete currentDashCfg[slotId].showCols;
            }

            saveDashConfig(currentDashCfg);

            renderInterface(false);
            close();
        });
        dialog.on('click', function(e) { if ($(e.target).hasClass('acu-edit-overlay')) close(); });
    };

    const destroy = () => {
        stopped = true;
        clearTimeout(waitTimer);
        waitTimer = null;
        clearTimeout(anchorTimer);
        anchorTimer = null;
        clearTimeout(unfreezeTimer);
        unfreezeTimer = null;
        clearTimeout(stBindTimer);
        stBindTimer = null;
        stUnsubs.forEach(({ es, name, fn }) => {
            try { es.removeListener(name, fn); } catch (e) {
                try { es.off?.(name, fn); } catch (e2) { /* already gone */ }
            }
        });
        stUnsubs = [];
        clearTimeout(UpdateController._resetTimer);
        clearTimeout(UpdateController._silentTimer);
        UpdateController._resetTimer = null;
        UpdateController._silentTimer = null;
        if (loadListener) {
            window.removeEventListener('load', loadListener);
            loadListener = null;
        }
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        try {
            const { $ } = getCore();
            if ($) {
                const stopSelectors = '.acu-data-display, .acu-nav-container, .acu-wrapper, .acu-edit-overlay, .acu-quick-view-overlay, .acu-cell-menu';
                $('body').off('wheel touchstart touchmove touchend click', stopSelectors);
                $('body').off('click.acu_autoclose');
                $('#send_but').off('click.acu_opt_hide');
                $('#send_textarea').off('keydown.acu_opt_hide');
                $(`#${SCRIPT_ID}-styles`).remove();
                $('.acu-wrapper, .acu-edit-overlay, .acu-cell-menu, .acu-quick-view-overlay, .acu-popup-overlay').remove();
                $('#' + ACU_MANAGED_HOST_ID).remove();
                if (managedScrollHandler) {
                    const sw = managedScrollWindow || window;
                    try { sw.removeEventListener('scroll', managedScrollHandler, true); } catch (e) { /* ignore */ }
                    try { sw.removeEventListener('resize', managedScrollHandler); } catch (e) { /* ignore */ }
                    if (managedClickHandler) { try { sw.document.removeEventListener('click', managedClickHandler, true); } catch (e) { /* ignore */ } }
                    managedScrollHandler = null;
                    managedClickHandler = null;
                    managedScrollWindow = null;
                }
                managedScrollBound = false;
                managedScrollState.hidden = false;
                if (managedScrollState.timer) { try { clearTimeout(managedScrollState.timer); } catch (e) { /* ignore */ } managedScrollState.timer = null; }
                if (ballMoveHandler && ballMoveDoc) { try { ballMoveDoc.removeEventListener('pointermove', ballMoveHandler, true); } catch (e) { /* ignore */ } }
                ballMoveHandler = null;
                ballMoveDoc = null;
            }
        } catch (e) {
            console.warn('[ACU UI] destroy cleanup failed:', e);
        }
        if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; }
        chatObservedEl = null;
        isInitialized = false;
    };

    const api = host.ACUVisualizerUI || {};
    api.destroy = destroy;
    host.ACUVisualizerUI = api;
    window.ACUVisualizerUI = api;

    const init = () => {
        if (stopped || isInitialized) return;
        addStyles();
        applyConfigStyles(getConfig());
        const loop = () => {
             if (stopped) return;
             const { $ } = getCore();
             if (getCore().getDB()?.exportTableAsJson && $) {
                  renderInterface(true);
                 const db = getCore().getDB();
                 if (!loadSnapshot()) {
                     const baseline = db.exportTableAsJson();
                     if (baseline) saveSnapshot(baseline);
                 }
                 if (db.registerTableUpdateCallback) {
                     db.registerTableUpdateCallback(UpdateController.handleUpdate);
                     if (db.registerTableFillStartCallback) {
                         db.registerTableFillStartCallback(() => {
                             if (stopped || turnBaselineFrozen) return;
                             const c = db.exportTableAsJson();
                             if (c) saveSnapshot(c);
                         });
                     }
                 }
                 bindSillyTavernLifecycle();
                 isInitialized = true;
                 ensureChatObserver();
                 clearInterval(presenceTimer);
                 presenceTimer = setInterval(reconcilePresence, 1500);
             } else {
                 waitTimer = setTimeout(loop, 1000);
             }
        };
        loop();
    };
    const { $ } = getCore();
    if ($) $(document).ready(init);
    else {
        loadListener = () => init();
        if (document.readyState === 'loading') {
            window.addEventListener('load', loadListener);
        } else {
            init();
        }
    }
})();
