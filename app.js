(() => {
  'use strict';

  const FREE_EXPORT_LIMIT = 100;
  const GAP_THRESHOLD_DAYS = 90; // 同一文件相邻记录间隔超过此天数，提示疑似时间缺口

  /* -------------------------------------------------------------------------- */
  /*  Pro 付款（USDT 三网络自动核销）—— 纯逻辑部分，可在 Node 下单测              */
  /* -------------------------------------------------------------------------- */

  const PRO_PRICE_USDT = 9;
  const PAYMENT_NETWORKS = {
    trc20: {
      id: 'trc20',
      label: 'TRC20 (TRON)',
      address: 'TQyMHg5GEJBBVKj2fpXN6KfeMF3Jzz9sDp',
      addressHint: 'Address starts with "T"',
      txHashPattern: /^[0-9a-fA-F]{64}$/
    },
    bep20: {
      id: 'bep20',
      label: 'BEP20 (BNB Chain)',
      address: '0x5FEBe6Fc75763d85024cc5020DC322D26E91Dd73',
      addressHint: 'Address starts with "0x"',
      txHashPattern: /^0x[0-9a-fA-F]{64}$/
    },
    arbitrum: {
      id: 'arbitrum',
      label: 'Arbitrum One',
      address: '0x5FEBe6Fc75763d85024cc5020DC322D26E91Dd73',
      addressHint: 'Address starts with "0x"',
      txHashPattern: /^0x[0-9a-fA-F]{64}$/
    }
  };
  const DEFAULT_PAYMENT_NETWORK = 'trc20';

  function isValidPaymentNetwork(network) {
    return Object.prototype.hasOwnProperty.call(PAYMENT_NETWORKS, network);
  }

  // 返回 { ok, normalized, error }；normalized 为去空格、EVM 补 0x 前缀并转小写后的 TxHash
  function validateTxHash(network, raw) {
    if (!isValidPaymentNetwork(network)) {
      return { ok: false, normalized: '', error: 'unknown_network' };
    }
    let hash = String(raw || '').trim().replace(/\s+/g, '');
    if (!hash) return { ok: false, normalized: '', error: 'empty' };
    if (network !== 'trc20') {
      if (/^0x/i.test(hash)) hash = '0x' + hash.slice(2);
      else if (/^[0-9a-fA-F]{64}$/.test(hash)) hash = '0x' + hash;
    }
    if (!PAYMENT_NETWORKS[network].txHashPattern.test(hash)) {
      return { ok: false, normalized: '', error: 'bad_format' };
    }
    return { ok: true, normalized: hash.toLowerCase(), error: '' };
  }

  // 网络切换状态机：切换网络会清空已建订单（订单绑定网络），TxHash 输入保留但需按新网络重新校验
  function paymentStateReducer(state, action) {
    switch (action.type) {
      case 'select_network':
        if (!isValidPaymentNetwork(action.network) || action.network === state.network) return state;
        return { ...state, network: action.network, order: null, status: 'idle', message: '' };
      case 'order_created':
        return { ...state, order: action.order, status: 'awaiting_payment', message: '' };
      case 'verify_started':
        return { ...state, status: 'verifying', message: '' };
      case 'verify_result':
        return { ...state, status: action.status, message: action.message || '' };
      case 'reset':
        return { network: DEFAULT_PAYMENT_NETWORK, order: null, status: 'idle', message: '' };
      default:
        return state;
    }
  }

  function paymentAddressFor(network) {
    return isValidPaymentNetwork(network) ? PAYMENT_NETWORKS[network].address : '';
  }

  // Node 单测出口：浏览器里 document 存在，不会走到这里
  if (typeof document === 'undefined' && typeof module !== 'undefined' && module.exports) {
    module.exports = {
      FREE_EXPORT_LIMIT, PRO_PRICE_USDT, PAYMENT_NETWORKS, DEFAULT_PAYMENT_NETWORK,
      isValidPaymentNetwork, validateTxHash, paymentStateReducer, paymentAddressFor
    };
    return;
  }

  // Field definitions and common exchange header aliases (matched in priority order)
  const FIELD_SPECS = [
    {
      key: 'time',
      label: 'Time',
      required: true,
      exactAliases: ['utc_time', 'time', 'timestamp', 'date', 'datetime', 'created_at', 'trade_time', 'transaction_time', '时间', '日期', '成交时间', '账单时间', '创建时间'],
      containsAliases: ['utc_time', 'timestamp', 'datetime', 'time', 'date', '时间']
    },
    {
      key: 'feeCoin',
      label: 'Fee Coin',
      required: false,
      exactAliases: ['fee_coin', 'fee_currency', 'feecoin', 'feecurrency', 'fee_asset', 'commission_asset', 'commission_coin', '手续费币种', '费用币种'],
      containsAliases: ['fee_coin', 'fee_currency', 'feecoin', 'feecurrency', 'fee_asset', 'commission_asset', '手续费币种']
    },
    {
      key: 'txHash',
      label: 'TxHash',
      required: false,
      exactAliases: ['txhash', 'tx_hash', 'txid', 'tx_id', 'hash', 'transaction_hash', 'bill_id', 'order_id', 'trade_id', '交易哈希', '哈希', '交易id', '流水号'],
      containsAliases: ['txhash', 'tx_hash', 'txid', 'hash', 'transaction_hash', '哈希']
    },
    {
      key: 'coin',
      label: 'Coin',
      required: true,
      exactAliases: ['coin', 'currency', 'asset', 'symbol', 'token', '币种', '资产', '货币'],
      containsAliases: ['coin', 'currency', 'asset', 'token', '币种']
    },
    {
      key: 'amount',
      label: 'Amount / Change',
      required: true,
      exactAliases: ['change', 'amount', 'qty', 'quantity', 'size', 'net_amount', 'delta', '变动', '数量', '金额', '净变动', '变化量'],
      containsAliases: ['change', 'amount', 'quantity', 'qty', '变动', '净变动', '数量']
    },
    {
      key: 'fee',
      label: 'Fee',
      required: false,
      exactAliases: ['fee', 'commission', 'gas_fee', 'network_fee', 'service_fee', 'gas', '手续费', '费用', '矿工费'],
      containsAliases: ['fee', 'commission', '手续费']
    },
    {
      key: 'type',
      label: 'Type',
      required: false,
      exactAliases: ['operation', 'type', 'action', 'category', 'subtype', 'bill_type', 'record_type', '类型', '操作', '业务类型', '账单类型'],
      containsAliases: ['operation', 'bill_type', 'record_type', 'type', 'action', '类型', '操作']
    }
  ];

  // 界面展示顺序
  const FIELD_DISPLAY_ORDER = ['time', 'type', 'coin', 'amount', 'fee', 'feeCoin', 'txHash'];

  // 全局状态
  const state = {
    files: [],          // [{ id, name, encoding, headers, rows, mapping, detectedExchange }]
    rawRowCount: 0,
    duplicateCount: 0,
    validRows: [],      // 清洗并去重后的行（已按当前设置排序）
    duplicateRows: [],  // 被剔除的重复行
    summary: [],        // 按币种汇总
    crossFeeCount: 0,
    anomalies: [],      // 异常行 [{ record, reasons }]
    timeGaps: [],       // 疑似时间缺口 [{ sourceFile, fromMs, toMs, days }]
    anomaliesExpanded: false,
    timezone: 'UTC',
    sortOrder: 'asc',
    mappingExpanded: true,
    dupsExpanded: false
  };

  let fileIdCounter = 1;
  let toastTimer = null;

  // DOM 引用
  const el = {
    dropZone: document.getElementById('drop-zone'),
    fileInput: document.getElementById('file-input'),
    timezoneSelect: document.getElementById('timezone-select'),
    sortSelect: document.getElementById('sort-select'),
    btnMerge: document.getElementById('btn-merge'),
    btnSample: document.getElementById('btn-sample'),
    btnClear: document.getElementById('btn-clear'),
    mappingSection: document.getElementById('mapping-section'),
    btnToggleMapping: document.getElementById('btn-toggle-mapping'),
    fileCards: document.getElementById('file-cards'),
    emptyState: document.getElementById('empty-state'),
    resultsArea: document.getElementById('results-area'),
    statRaw: document.getElementById('stat-raw'),
    statFiles: document.getElementById('stat-files'),
    statDups: document.getElementById('stat-dups'),
    statValid: document.getElementById('stat-valid'),
    statTimeHint: document.getElementById('stat-time-hint'),
    statCoins: document.getElementById('stat-coins'),
    statCrossFee: document.getElementById('stat-cross-fee'),
    summaryTbody: document.getElementById('summary-tbody'),
    detailTbody: document.getElementById('detail-tbody'),
    detailSubtitle: document.getElementById('detail-subtitle'),
    searchInput: document.getElementById('search-input'),
    filterCrossFee: document.getElementById('filter-cross-fee'),
    filterCount: document.getElementById('filter-count'),
    thTime: document.getElementById('th-time'),
    thTzLabel: document.getElementById('th-tz-label'),
    sortArrow: document.getElementById('sort-arrow'),
    btnExportFree: document.getElementById('btn-export-free'),
    btnExportKoinly: document.getElementById('btn-export-koinly'),
    btnExportCoinLedger: document.getElementById('btn-export-coinledger'),
    btnExportPro: document.getElementById('btn-export-pro'),
    dupsPanel: document.getElementById('dups-panel'),
    dupsCountBadge: document.getElementById('dups-count-badge'),
    btnToggleDups: document.getElementById('btn-toggle-dups'),
    dupsTableWrap: document.getElementById('dups-table-wrap'),
    dupsTbody: document.getElementById('dups-tbody'),
    anomaliesPanel: document.getElementById('anomalies-panel'),
    anomaliesCountBadge: document.getElementById('anomalies-count-badge'),
    btnToggleAnomalies: document.getElementById('btn-toggle-anomalies'),
    btnDownloadAnomalies: document.getElementById('btn-download-anomalies'),
    anomaliesTableWrap: document.getElementById('anomalies-table-wrap'),
    anomaliesTbody: document.getElementById('anomalies-tbody'),
    gapsTbody: document.getElementById('gaps-tbody'),
    proModal: document.getElementById('pro-modal'),
    btnCloseModal: document.getElementById('btn-close-modal'),
    btnModalOk: document.getElementById('btn-modal-ok'),
    btnCopyAddress: document.getElementById('btn-copy-address'),
    proAddress: document.getElementById('pro-address'),
    btnCopyEmail: document.getElementById('btn-copy-email'),
    proEmail: document.getElementById('pro-email'),
    proSigninBox: document.getElementById('pro-signin-box'),
    btnProSignin: document.getElementById('btn-pro-signin'),
    proPayBox: document.getElementById('pro-pay-box'),
    proNetworkBtns: Array.from(document.querySelectorAll('[data-pay-network]')),
    proNetworkLabel: document.getElementById('pro-network-label'),
    proAddressHint: document.getElementById('pro-address-hint'),
    proOrderInfo: document.getElementById('pro-order-info'),
    proTxHashInput: document.getElementById('pro-txhash-input'),
    btnVerifyPayment: document.getElementById('btn-verify-payment'),
    proPayStatus: document.getElementById('pro-pay-status'),
    toast: document.getElementById('toast')
  };

  /* -------------------------------------------------------------------------- */
  /*  精确十进制工具（BigInt 实现，避免 JS 浮点数 0.1+0.2 误差）                  */
  /* -------------------------------------------------------------------------- */

  function parseDecimal(raw) {
    if (raw === null || raw === undefined) return { scaled: 0n, scale: 0, valid: false };
    let str = String(raw).trim().replace(/,/g, '').replace(/\u00a0/g, '');
    if (!str || str === '-' || str === '--') return { scaled: 0n, scale: 0, valid: false };

    // 处理科学计数法，如 1.25e-8
    const sciMatch = str.match(/^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/);
    if (sciMatch) {
      const sign = sciMatch[1] === '-' ? '-' : '';
      const intPart = sciMatch[2];
      const fracPart = sciMatch[3] || '';
      const exp = parseInt(sciMatch[4], 10);
      const digits = intPart + fracPart;
      const newShift = exp - fracPart.length;
      if (newShift >= 0) {
        str = sign + digits + '0'.repeat(Math.min(newShift, 30));
      } else {
        const decPos = digits.length + newShift;
        if (decPos > 0) {
          str = sign + digits.slice(0, decPos) + '.' + digits.slice(decPos);
        } else {
          str = sign + '0.' + '0'.repeat(Math.min(-decPos, 30)) + digits;
        }
      }
    }

    const match = str.match(/^([+-]?)(\d*)(?:\.(\d*))?$/);
    if (!match || (match[2] === '' && !match[3])) {
      return { scaled: 0n, scale: 0, valid: false };
    }

    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2] || '0';
    const fracPart = match[3] || '';
    const scale = fracPart.length;
    const scaled = sign * BigInt(intPart + fracPart);
    return normalizeDecimal({ scaled, scale, valid: true });
  }

  function normalizeDecimal(dec) {
    let { scaled, scale } = dec;
    if (scaled === 0n) return { scaled: 0n, scale: 0, valid: dec.valid !== false };
    while (scale > 0 && scaled % 10n === 0n) {
      scaled /= 10n;
      scale -= 1;
    }
    return { scaled, scale, valid: dec.valid !== false };
  }

  function addDecimal(a, b) {
    const scale = Math.max(a.scale, b.scale);
    const sa = a.scaled * (10n ** BigInt(scale - a.scale));
    const sb = b.scaled * (10n ** BigInt(scale - b.scale));
    return normalizeDecimal({ scaled: sa + sb, scale, valid: true });
  }

  function absDecimal(dec) {
    return { scaled: dec.scaled < 0n ? -dec.scaled : dec.scaled, scale: dec.scale, valid: dec.valid };
  }

  function decimalToPlain(dec) {
    const n = normalizeDecimal(dec);
    if (n.scaled === 0n) return '0';
    const neg = n.scaled < 0n;
    const digits = (neg ? -n.scaled : n.scaled).toString();
    let result;
    if (n.scale === 0) {
      result = digits;
    } else if (digits.length <= n.scale) {
      result = '0.' + '0'.repeat(n.scale - digits.length) + digits;
    } else {
      const idx = digits.length - n.scale;
      result = digits.slice(0, idx) + '.' + digits.slice(idx);
    }
    return neg ? '-' + result : result;
  }

  function formatDecimalDisplay(dec, { showPlus = false } = {}) {
    const plain = decimalToPlain(dec);
    if (plain === '0') return '0';
    const neg = plain.startsWith('-');
    const unsigned = neg ? plain.slice(1) : plain;
    const [intPart, fracPart] = unsigned.split('.');
    const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const core = fracPart ? `${groupedInt}.${fracPart}` : groupedInt;
    if (neg) return `-${core}`;
    return showPlus ? `+${core}` : core;
  }

  /* -------------------------------------------------------------------------- */
  /*  CSV 解析器（支持引号、转义双引号、换行、BOM、CRLF/LF/CR）                  */
  /* -------------------------------------------------------------------------- */

  function decodeBuffer(buffer) {
    try {
      const utf8 = new TextDecoder('utf-8', { fatal: true });
      return { text: utf8.decode(buffer), encoding: 'UTF-8' };
    } catch {
      try {
        const gbk = new TextDecoder('gb18030');
        return { text: gbk.decode(buffer), encoding: 'GBK' };
      } catch {
        return { text: new TextDecoder('utf-8').decode(buffer), encoding: 'UTF-8' };
      }
    }
  }

  function parseCSV(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const rows = [];
    let currentRow = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(field);
        field = '';
      } else if (ch === '\r') {
        currentRow.push(field);
        rows.push(currentRow);
        currentRow = [];
        field = '';
        if (clean[i + 1] === '\n') i++;
      } else if (ch === '\n') {
        currentRow.push(field);
        rows.push(currentRow);
        currentRow = [];
        field = '';
      } else {
        field += ch;
      }
    }

    if (field.length > 0 || currentRow.length > 0) {
      currentRow.push(field);
      rows.push(currentRow);
    }

    // 剔除完全空行
    const nonEmpty = rows.filter(r => r.some(cell => cell.trim() !== ''));
    if (nonEmpty.length === 0) return { headers: [], rows: [] };

    const headers = nonEmpty[0].map((h, idx) => {
      const trimmed = h.trim();
      return trimmed || `Column_${idx + 1}`;
    });
    const dataRows = nonEmpty.slice(1).map(row => {
      const padded = row.slice(0, headers.length);
      while (padded.length < headers.length) padded.push('');
      return padded;
    });

    return { headers, rows: dataRows };
  }

  /* -------------------------------------------------------------------------- */
  /*  列名自动识别与交易所风格提示                                                */
  /* -------------------------------------------------------------------------- */

  function normalizeHeader(name) {
    return name.trim().toLowerCase().replace(/[\s\-]+/g, '_');
  }

  function autoDetectMapping(headers) {
    const mapping = {};
    const usedIndices = new Set();
    const normHeaders = headers.map(normalizeHeader);

    // 第一轮：精确匹配
    for (const spec of FIELD_SPECS) {
      let foundIdx = -1;
      for (const alias of spec.exactAliases) {
        const normAlias = normalizeHeader(alias);
        const idx = normHeaders.findIndex((h, i) => !usedIndices.has(i) && h === normAlias);
        if (idx !== -1) {
          foundIdx = idx;
          break;
        }
      }
      if (foundIdx !== -1) {
        mapping[spec.key] = foundIdx;
        usedIndices.add(foundIdx);
      } else {
        mapping[spec.key] = -1;
      }
    }

    // 第二轮：包含匹配（仅对未匹配字段）
    for (const spec of FIELD_SPECS) {
      if (mapping[spec.key] !== -1) continue;
      let foundIdx = -1;
      for (const alias of spec.containsAliases) {
        const normAlias = normalizeHeader(alias);
        const idx = normHeaders.findIndex((h, i) => !usedIndices.has(i) && h.includes(normAlias));
        if (idx !== -1) {
          foundIdx = idx;
          break;
        }
      }
      if (foundIdx !== -1) {
        mapping[spec.key] = foundIdx;
        usedIndices.add(foundIdx);
      }
    }

    return mapping;
  }

  function detectExchangeHint(headers) {
    const set = new Set(headers.map(normalizeHeader));
    if (set.has('utc_time') && set.has('change') && set.has('coin')) return 'Binance Format';
    if (set.has('time') && set.has('currency') && set.has('amount')) return 'OKX Format';
    if (set.has('utc_time') || set.has('operation')) return 'Binance-like';
    if (set.has('fee_currency') || set.has('bill_type')) return 'OKX-like';
    return 'Custom Headers';
  }

  /* -------------------------------------------------------------------------- */
  /*  时间格式清洗：统一成 YYYY-MM-DD HH:MM:SS（支持毫秒与时区偏移）              */
  /* -------------------------------------------------------------------------- */

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function formatUtcMs(epochMs, offsetHours = 0) {
    const d = new Date(epochMs + offsetHours * 3600 * 1000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
  }

  function parseTimestamp(raw) {
    const str = String(raw || '').trim();
    if (!str) return { valid: false, epochMs: Number.POSITIVE_INFINITY, utcStr: '', displayStr: '—', raw: '' };

    // Unix 秒 (10位) 或 毫秒 (13位)
    if (/^\d{10}$/.test(str)) {
      const epochMs = Number(str) * 1000;
      return { valid: true, epochMs, utcStr: formatUtcMs(epochMs, 0), raw: str };
    }
    if (/^\d{13}$/.test(str)) {
      const epochMs = Number(str);
      return { valid: true, epochMs, utcStr: formatUtcMs(epochMs, 0), raw: str };
    }

    // 常见格式：YYYY-MM-DD[ T]HH:MM:SS(.frac)?(Z|UTC|GMT|[+-]HH:?MM)?
    const re = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.(\d+))?)?(?:\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2}))?$/i;
    const m = str.match(re);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      const hour = Number(m[4] || 0);
      const min = Number(m[5] || 0);
      const sec = Number(m[6] || 0);
      const fracRaw = m[7] || '0';
      const ms = Number(fracRaw.slice(0, 3).padEnd(3, '0'));
      const tzToken = (m[8] || '').toUpperCase();

      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour <= 23 && min <= 59 && sec <= 59) {
        let tzOffsetMinutes = 0;
        if (tzToken && tzToken !== 'Z' && tzToken !== 'UTC' && tzToken !== 'GMT') {
          const sign = tzToken.startsWith('-') ? -1 : 1;
          const digits = tzToken.slice(1).replace(':', '');
          const offH = Number(digits.slice(0, 2));
          const offM = Number(digits.slice(2, 4) || 0);
          tzOffsetMinutes = sign * (offH * 60 + offM);
        }
        const utcMs = Date.UTC(year, month - 1, day, hour, min, sec, ms) - tzOffsetMinutes * 60 * 1000;
        return {
          valid: true,
          epochMs: utcMs,
          utcStr: formatUtcMs(utcMs, 0),
          raw: str
        };
      }
    }

    // 回退到原生 Date.parse
    const parsed = Date.parse(str);
    if (!Number.isNaN(parsed)) {
      return {
        valid: true,
        epochMs: parsed,
        utcStr: formatUtcMs(parsed, 0),
        raw: str
      };
    }

    return { valid: false, epochMs: Number.POSITIVE_INFINITY, utcStr: str, raw: str };
  }

  /* -------------------------------------------------------------------------- */
  /*  核心合并、清洗、去重与汇总流程                                              */
  /* -------------------------------------------------------------------------- */


  // [2026-12-26 修复] 真实格式识别与带币种后缀的金额拆分，如 "0.0100000000BTC"
  function splitAmountUnit(raw) {
    const str = String(raw || '').trim();
    const m = str.match(/^([+-]?[\d,]*\.?\d+(?:[eE][+-]?\d+)?)\s*([A-Za-z][A-Za-z0-9]*)?$/);
    if (!m) return { num: str, unit: '' };
    return { num: m[1], unit: (m[2] || '').toUpperCase() };
  }

  function headerIndex(file, names) {
    const norm = file.headers.map(normalizeHeader);
    for (const n of names) {
      const idx = norm.indexOf(normalizeHeader(n));
      if (idx !== -1) return idx;
    }
    return -1;
  }

  function detectRealFormat(file) {
    const set = new Set(file.headers.map(normalizeHeader));
    if (set.has('pair') && set.has('side') && set.has('executed')) return 'binance-spot';
    if (set.has('instrument') && set.has('trade_type') && set.has('unit')) return 'okx-trading';
    if (set.has('utc_time') && set.has('operation') && set.has('coin') && set.has('change')) return 'binance-bill';
    return 'generic';
  }

  function processAllFiles() {
    const validRows = [];
    const duplicateRows = [];
    let rawRowCount = 0;
    let crossFeeCount = 0;

    // 第一遍：逐文件把行标准化成 record（暂不去重）
    const perFileRecords = [];
    for (const file of state.files) {
      const m = file.mapping;
      const format = detectRealFormat(file);
      const records = [];
      for (let rowIdx = 0; rowIdx < file.rows.length; rowIdx++) {
        rawRowCount++;
        const row = file.rows[rowIdx];
        const cell = idx => (idx >= 0 ? (row[idx] ?? '').trim() : '');

        let rawTime = cell(m.time);
        let rawType = cell(m.type);
        let rawCoin = cell(m.coin).toUpperCase();
        let rawAmount = cell(m.amount);
        let rawFee = cell(m.fee);
        let rawFeeCoin = cell(m.feeCoin).toUpperCase();
        let rawTxHash = cell(m.txHash);
        // [2026-12-27 税务模板] Binance 现货计价币腿，仅供税务导出配对，不参与清洗导出/统计/去重
        let quoteCoin = '';
        let quoteAmountPlain = '';

        if (format === 'binance-spot') {
          // Date(UTC),Pair,Side,Price,Executed,Amount,Fee
          // Executed="0.01BTC" 是基础币数量，Amount="650USDT" 是计价币金额，Fee 带币种后缀
          const executed = splitAmountUnit(cell(headerIndex(file, ['executed'])));
          const quoteParts = splitAmountUnit(cell(headerIndex(file, ['amount'])));
          const feeParts = splitAmountUnit(cell(headerIndex(file, ['fee'])));
          quoteCoin = quoteParts.unit;
          const quoteDec = absDecimal(parseDecimal(quoteParts.num));
          quoteAmountPlain = quoteDec.valid ? decimalToPlain(quoteDec) : '';
          rawTime = cell(headerIndex(file, ['date(utc)', 'date', 'time']));
          rawType = cell(headerIndex(file, ['side']));
          rawCoin = executed.unit;
          const sign = rawType.toUpperCase() === 'SELL' ? '-' : '';
          rawAmount = sign + executed.num.replace(/^-/, '');
          rawFee = feeParts.num;
          rawFeeCoin = feeParts.unit;
          rawTxHash = '';
        } else if (format === 'okx-trading') {
          // id,Order id,Time,Trade Type,Instrument,Type,Amount,Unit,PL,Fee,Position Change,...
          // 两条腿共享 Order id，它不是 TxHash；币种在第一个 Unit 列，金额符号看 Position Change
          rawTime = cell(headerIndex(file, ['time']));
          rawType = cell(headerIndex(file, ['type']));
          rawCoin = cell(headerIndex(file, ['unit'])).toUpperCase();
          const posChange = cell(headerIndex(file, ['position_change']));
          rawAmount = posChange !== '' ? posChange : cell(headerIndex(file, ['amount']));
          rawFee = cell(headerIndex(file, ['fee']));
          rawFeeCoin = rawCoin;
          rawTxHash = '';
        } else if (format === 'binance-bill') {
          // User_ID,UTC_Time,Account,Operation,Coin,Change,Remark
          // 无 Fee/TxHash 列；手续费是独立的 Operation=Fee 行
          if (/fee/i.test(rawType)) {
            rawFee = rawAmount;
            rawFeeCoin = rawCoin;
          }
          rawTxHash = '';
        } else {
          // 通用格式：金额/手续费可能带币种后缀，拆出来补币种
          const amtParts = splitAmountUnit(rawAmount);
          if (amtParts.unit) { rawAmount = amtParts.num; if (!rawCoin) rawCoin = amtParts.unit; }
          const feeParts = splitAmountUnit(rawFee);
          if (feeParts.unit) { rawFee = feeParts.num; if (!rawFeeCoin) rawFeeCoin = feeParts.unit; }
        }

        const timeObj = parseTimestamp(rawTime);
        const amountDec = parseDecimal(rawAmount);
        const feeDec = absDecimal(parseDecimal(rawFee));
        const hasFee = feeDec.valid && feeDec.scaled > 0n;
        const effectiveFeeCoin = hasFee ? (rawFeeCoin || rawCoin) : '';
        const isCrossFee = hasFee && rawCoin !== '' && effectiveFeeCoin !== rawCoin;

        // [修复] 去重键含类型/手续费/毫秒；同一文件内的相同行不在此判定，见多重集逻辑
        const dedupKey = [
          format, // 只在同一种格式（同一来源的重叠导出）之间去重，跨交易所相同记录是两笔
          rawTxHash.toLowerCase(),
          timeObj.valid ? String(timeObj.epochMs) : rawTime,
          rawType.toLowerCase(),
          rawCoin,
          amountDec.valid ? decimalToPlain(amountDec) : rawAmount,
          hasFee ? decimalToPlain(feeDec) : '0',
          effectiveFeeCoin
        ].join('|');

        records.push({
          timeValid: timeObj.valid,
          epochMs: timeObj.epochMs,
          utcTime: timeObj.valid ? timeObj.utcStr : (rawTime || '—'),
          rawTime,
          type: rawType || '—',
          coin: rawCoin || 'UNKNOWN',
          amountDec,
          amountPlain: amountDec.valid ? decimalToPlain(amountDec) : rawAmount,
          feeDec,
          feePlain: hasFee ? decimalToPlain(feeDec) : '0',
          hasFee,
          feeCoin: effectiveFeeCoin,
          isCrossFee,
          txHash: rawTxHash,
          quoteCoin,
          quoteAmountPlain,
          sourceFile: file.name,
          sourceRow: rowIdx + 2,
          dedupKey
        });
      }
      perFileRecords.push(records);
    }

    // [修复] 多重集去重：某个键保留次数 = 它在单个文件里出现的最大次数。
    // 同一文件内同秒同量两笔真实成交都保留；重叠导入的同一段记录只算一次。
    const allowedCount = new Map();
    for (const records of perFileRecords) {
      const counts = new Map();
      for (const r of records) counts.set(r.dedupKey, (counts.get(r.dedupKey) || 0) + 1);
      for (const [key, count] of counts) {
        allowedCount.set(key, Math.max(allowedCount.get(key) || 0, count));
      }
    }
    const emittedCount = new Map();
    const firstEmitted = new Map();
    for (const records of perFileRecords) {
      for (const record of records) {
        const emitted = emittedCount.get(record.dedupKey) || 0;
        if (emitted < (allowedCount.get(record.dedupKey) || 0)) {
          emittedCount.set(record.dedupKey, emitted + 1);
          if (!firstEmitted.has(record.dedupKey)) firstEmitted.set(record.dedupKey, record);
          validRows.push(record);
          if (record.isCrossFee) crossFeeCount++;
        } else {
          const original = firstEmitted.get(record.dedupKey);
          duplicateRows.push({
            record,
            originalRef: original ? `${original.sourceFile} #${original.sourceRow}` : ''
          });
        }
      }
    }

    // 排序
    const dir = state.sortOrder === 'desc' ? -1 : 1;
    validRows.sort((a, b) => {
      if (a.timeValid !== b.timeValid) return a.timeValid ? -1 : 1;
      if (a.epochMs !== b.epochMs) return (a.epochMs - b.epochMs) * dir;
      const coinCmp = a.coin.localeCompare(b.coin);
      if (coinCmp !== 0) return coinCmp;
      return a.txHash.localeCompare(b.txHash);
    });

    // 按币种分开汇总净变动数量与累计手续费
    const summaryMap = new Map();
    const ensureCoin = coin => {
      if (!summaryMap.has(coin)) {
        summaryMap.set(coin, {
          coin,
          txCount: 0,
          netChange: { scaled: 0n, scale: 0, valid: true },
          feeCount: 0,
          totalFee: { scaled: 0n, scale: 0, valid: true },
          hasCrossFeePaid: false,
          hasCrossFeeCharged: false
        });
      }
      return summaryMap.get(coin);
    };

    for (const r of validRows) {
      if (r.coin && r.coin !== 'UNKNOWN') {
        const entry = ensureCoin(r.coin);
        entry.txCount += 1;
        if (r.amountDec.valid) {
          entry.netChange = addDecimal(entry.netChange, r.amountDec);
        }
        if (r.isCrossFee) {
          entry.hasCrossFeeCharged = true;
        }
      }
      if (r.hasFee && r.feeCoin) {
        const feeEntry = ensureCoin(r.feeCoin);
        feeEntry.feeCount += 1;
        feeEntry.totalFee = addDecimal(feeEntry.totalFee, r.feeDec);
        if (r.isCrossFee) {
          feeEntry.hasCrossFeePaid = true;
        }
      }
    }

    const summary = Array.from(summaryMap.values()).sort((a, b) => a.coin.localeCompare(b.coin));

    state.rawRowCount = rawRowCount;
    state.duplicateCount = duplicateRows.length;
    state.validRows = validRows;
    state.duplicateRows = duplicateRows;
    state.summary = summary;
    state.crossFeeCount = crossFeeCount;
    state.anomalies = computeAnomalies(validRows);
    state.timeGaps = computeTimeGaps(validRows);

    renderAll();
  }

  function getDisplayTime(record) {
    if (!record.timeValid) return record.rawTime || '—';
    const offset = state.timezone === 'UTC+8' ? 8 : 0;
    return formatUtcMs(record.epochMs, offset);
  }

  /* -------------------------------------------------------------------------- */
  /*  渲染视图                                                                   */
  /* -------------------------------------------------------------------------- */

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function shortenHash(hash) {
    if (!hash) return '—';
    if (hash.length <= 16) return hash;
    return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
  }

  function renderStats() {
    el.statRaw.textContent = state.rawRowCount.toLocaleString();
    el.statFiles.textContent = `${state.files.length} file${state.files.length === 1 ? '' : 's'} loaded`;
    el.statDups.textContent = state.duplicateCount.toLocaleString();
    el.statValid.textContent = state.validRows.length.toLocaleString();
    el.statTimeHint.textContent = `Standardized to YYYY-MM-DD HH:MM:SS (${state.timezone})`;
    el.statCoins.textContent = state.summary.length.toLocaleString();
    el.statCrossFee.textContent = `${state.crossFeeCount} cross-currency fee${state.crossFeeCount === 1 ? '' : 's'}`;

    el.btnExportFree.textContent = state.validRows.filter(r => !isExportAnomalyRow(r)).length > FREE_EXPORT_LIMIT
      ? `Export First ${FREE_EXPORT_LIMIT} Rows (Free)`
      : 'Export CSV (UTF-8 BOM)';

    const hasFiles = state.files.length > 0;
    el.btnMerge.disabled = !hasFiles;
    el.btnClear.disabled = !hasFiles;
    el.mappingSection.hidden = !hasFiles;
    el.emptyState.hidden = hasFiles;
    el.resultsArea.hidden = !hasFiles;
    el.thTzLabel.textContent = state.timezone;
    el.sortArrow.textContent = state.sortOrder === 'asc' ? '↑' : '↓';
  }

  function renderFileCards() {
    if (!state.mappingExpanded) {
      el.fileCards.hidden = true;
      el.btnToggleMapping.textContent = 'Expand Mapping';
      return;
    }
    el.fileCards.hidden = false;
    el.btnToggleMapping.textContent = 'Collapse Mapping';

    const html = state.files.map(file => {
      const optionsBase = `<option value="-1">(Unmapped)</option>` +
        file.headers.map((h, i) => `<option value="${i}">${escapeHtml(h)}</option>`).join('');

      const fieldsHtml = FIELD_DISPLAY_ORDER.map(key => {
        const spec = FIELD_SPECS.find(s => s.key === key);
        const mappedIdx = file.mapping[key];
        const cls = mappedIdx === -1
          ? (spec.required ? 'unmapped-req' : '')
          : 'auto-ok';
        const options = optionsBase.replace(
          `value="${mappedIdx}"`,
          `value="${mappedIdx}" selected`
        );
        return `
          <div class="mapping-field">
            <label>${escapeHtml(spec.label)}${spec.required ? '<span class="req-star">*</span>' : ''}</label>
            <select data-file-id="${file.id}" data-field-key="${key}" class="${cls}">
              ${options}
            </select>
          </div>
        `;
      }).join('');

      return `
        <div class="file-card">
          <div class="file-card-top">
            <div class="file-meta">
              <span class="file-name">${escapeHtml(file.name)}</span>
              <span class="badge badge-blue">${escapeHtml(file.detectedExchange)}</span>
              <span class="badge badge-slate">${file.rows.length} row${file.rows.length === 1 ? '' : 's'}</span>
              <span class="badge badge-slate">${escapeHtml(file.encoding)}</span>
            </div>
            <button type="button" class="file-remove" data-remove-id="${file.id}">Remove</button>
          </div>
          <div class="mapping-grid">${fieldsHtml}</div>
        </div>
      `;
    }).join('');

    el.fileCards.innerHTML = html;
  }

  function renderSummary() {
    if (state.summary.length === 0) {
      el.summaryTbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:20px;">No valid asset data yet. Please check the column mappings above.</td></tr>`;
      return;
    }

    const html = state.summary.map(item => {
      const netCls = item.netChange.scaled > 0n
        ? 'val-pos'
        : (item.netChange.scaled < 0n ? 'val-neg' : 'val-zero');
      const netText = item.txCount > 0
        ? formatDecimalDisplay(item.netChange, { showPlus: true })
        : '0';
      const feeCls = item.totalFee.scaled > 0n ? 'val-fee' : 'val-zero';
      const feeText = item.totalFee.scaled > 0n
        ? formatDecimalDisplay(item.totalFee)
        : '0';

      let roleBadge = '<span class="badge badge-slate">Trade Only</span>';
      if (item.txCount === 0 && item.feeCount > 0) {
        roleBadge = '<span class="badge badge-warn">Fee Only</span>';
      } else if (item.hasCrossFeePaid || item.hasCrossFeeCharged) {
        roleBadge = '<span class="badge badge-warn">Cross-Currency Fee</span>';
      } else if (item.feeCount > 0) {
        roleBadge = '<span class="badge badge-emerald">Trade + Same-Currency Fee</span>';
      }

      return `
        <tr>
          <td><span class="coin-pill${item.txCount === 0 ? ' coin-pill-cross' : ''}">${escapeHtml(item.coin)}</span></td>
          <td class="num">${item.txCount}</td>
          <td class="num ${netCls}">${netText}</td>
          <td class="num">${item.feeCount}</td>
          <td class="num ${feeCls}">${feeText}</td>
          <td>${roleBadge}</td>
        </tr>
      `;
    }).join('');

    el.summaryTbody.innerHTML = html;
  }

  function renderDetailTable() {
    const keyword = el.searchInput.value.trim().toLowerCase();
    const onlyCrossFee = el.filterCrossFee.checked;

    const filtered = state.validRows.filter(r => {
      if (onlyCrossFee && !r.isCrossFee) return false;
      if (!keyword) return true;
      return (
        r.coin.toLowerCase().includes(keyword) ||
        r.feeCoin.toLowerCase().includes(keyword) ||
        r.type.toLowerCase().includes(keyword) ||
        r.txHash.toLowerCase().includes(keyword) ||
        r.sourceFile.toLowerCase().includes(keyword)
      );
    });

    el.filterCount.textContent = `Showing ${filtered.length} / ${state.validRows.length} rows`;

    const cleanCount = state.validRows.filter(r => !isExportAnomalyRow(r)).length;
    const excludedCount = state.validRows.length - cleanCount;
    const freeNote = (cleanCount > FREE_EXPORT_LIMIT
      ? `Free export saves the first ${FREE_EXPORT_LIMIT} rows out of ${cleanCount} clean rows.`
      : `All ${cleanCount} clean rows fit within the ${FREE_EXPORT_LIMIT}-row free export.`)
      + (excludedCount > 0 ? ` ${excludedCount} anomaly row${excludedCount === 1 ? '' : 's'} excluded from export (see Anomalies panel).` : '');
    el.detailSubtitle.textContent = `Sorted by standardized timestamp (${state.sortOrder === 'asc' ? 'oldest first' : 'newest first'}). ${freeNote}`;

    if (filtered.length === 0) {
      el.detailTbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#64748b;padding:24px;">No matching ledger records found.</td></tr>`;
      return;
    }

    const html = filtered.map(r => {
      const amtCls = !r.amountDec.valid
        ? ''
        : (r.amountDec.scaled > 0n ? 'val-pos' : (r.amountDec.scaled < 0n ? 'val-neg' : 'val-zero'));
      const amtText = r.amountDec.valid
        ? formatDecimalDisplay(r.amountDec, { showPlus: true })
        : escapeHtml(r.amountPlain || '—');

      const feeText = r.hasFee ? formatDecimalDisplay(r.feeDec) : '0';
      const feeCls = r.hasFee ? 'val-fee' : 'val-zero';
      const feeCoinCell = r.hasFee
        ? `<span class="coin-pill${r.isCrossFee ? ' coin-pill-cross' : ''}">${escapeHtml(r.feeCoin)}</span>`
        : '<span class="val-zero">—</span>';

      const timeStr = getDisplayTime(r);
      const timeCell = r.timeValid
        ? `<span class="mono">${escapeHtml(timeStr)}</span>`
        : `<span class="mono time-invalid" title="Unrecognized timestamp format">${escapeHtml(timeStr)}</span>`;

      const txCell = r.txHash
        ? `<span class="tx-hash" data-copy="${escapeHtml(r.txHash)}" title="Click to copy full TxHash: ${escapeHtml(r.txHash)}">${escapeHtml(shortenHash(r.txHash))}</span>`
        : '<span class="val-zero">—</span>';

      return `
        <tr>
          <td>${timeCell}</td>
          <td>${escapeHtml(r.type)}</td>
          <td><span class="coin-pill">${escapeHtml(r.coin)}</span></td>
          <td class="num ${amtCls}">${amtText}</td>
          <td class="num ${feeCls}">${feeText}</td>
          <td>${feeCoinCell}</td>
          <td>${txCell}</td>
          <td><span class="source-tag" title="${escapeHtml(r.sourceFile)} (row ${r.sourceRow})">${escapeHtml(r.sourceFile)}</span></td>
        </tr>
      `;
    }).join('');

    el.detailTbody.innerHTML = html;
  }

  function renderDuplicates() {
    if (state.duplicateRows.length === 0) {
      el.dupsPanel.hidden = true;
      return;
    }
    el.dupsPanel.hidden = false;
    el.dupsCountBadge.textContent = String(state.duplicateRows.length);
    el.dupsTableWrap.hidden = !state.dupsExpanded;
    el.btnToggleDups.textContent = state.dupsExpanded ? 'Hide List' : 'Show List';

    if (!state.dupsExpanded) return;

    el.dupsTbody.innerHTML = state.duplicateRows.map(({ record, originalRef }) => `
      <tr>
        <td class="mono">${escapeHtml(record.utcTime)}</td>
        <td><span class="coin-pill">${escapeHtml(record.coin)}</span></td>
        <td class="num">${record.amountDec.valid ? formatDecimalDisplay(record.amountDec, { showPlus: true }) : escapeHtml(record.amountPlain)}</td>
        <td class="mono" title="${escapeHtml(record.txHash)}">${escapeHtml(shortenHash(record.txHash))}</td>
        <td><span class="source-tag">${escapeHtml(record.sourceFile)} #${record.sourceRow}</span></td>
        <td class="mono">${escapeHtml(originalRef)}</td>
      </tr>
    `).join('');
  }


  /* -------------------------------------------------------------------------- */
  /*  [2026-12-27] 异常与缺口报告：异常行单独展示并从清洗导出中排除，           */
  /*  时间缺口只作提示（可能是正常无交易），不自动补行、不猜测。                  */
  /* -------------------------------------------------------------------------- */

  // 面板展示口径：UNKNOWN 币种 / 金额无效 / 时间无效 / 类型为空
  function anomalyReasons(record) {
    const reasons = [];
    if (!record.coin || record.coin === 'UNKNOWN') reasons.push('Unknown coin');
    if (!record.amountDec || !record.amountDec.valid) reasons.push('Invalid amount');
    if (!record.timeValid) reasons.push('Invalid time');
    if (!record.type || record.type === '—') reasons.push('Missing type');
    return reasons;
  }

  // 清洗导出排除口径（类型为空但币种/金额/时间正常的不排除）
  function isExportAnomalyRow(record) {
    return !record.coin || record.coin === 'UNKNOWN'
      || !record.amountDec || !record.amountDec.valid
      || !record.timeValid;
  }

  function computeAnomalies(rows) {
    const result = [];
    for (const record of rows) {
      const reasons = anomalyReasons(record);
      if (reasons.length > 0) result.push({ record, reasons });
    }
    return result;
  }

  function computeTimeGaps(rows) {
    const byFile = new Map();
    for (const r of rows) {
      if (!r.timeValid || !Number.isFinite(r.epochMs)) continue;
      if (!byFile.has(r.sourceFile)) byFile.set(r.sourceFile, []);
      byFile.get(r.sourceFile).push(r.epochMs);
    }
    const gaps = [];
    const thresholdMs = GAP_THRESHOLD_DAYS * 24 * 60 * 60 * 1000;
    for (const [sourceFile, times] of byFile) {
      times.sort((a, b) => a - b);
      for (let i = 1; i < times.length; i++) {
        const diff = times[i] - times[i - 1];
        if (diff > thresholdMs) {
          gaps.push({
            sourceFile,
            fromMs: times[i - 1],
            toMs: times[i],
            days: Math.floor(diff / (24 * 60 * 60 * 1000))
          });
        }
      }
    }
    return gaps.sort((a, b) => a.fromMs - b.fromMs);
  }

  // 清洗导出选行：先排除异常行，再按免费上限截断
  function selectExportRows(rows, limit) {
    const clean = rows.filter(r => !isExportAnomalyRow(r));
    return {
      rows: limit ? clean.slice(0, limit) : clean,
      excluded: rows.length - clean.length
    };
  }

  function renderAnomalies() {
    if (!el.anomaliesPanel) return;
    const total = state.anomalies.length + state.timeGaps.length;
    if (total === 0) {
      el.anomaliesPanel.hidden = true;
      return;
    }
    el.anomaliesPanel.hidden = false;
    el.anomaliesCountBadge.textContent = String(total);
    el.anomaliesTableWrap.hidden = !state.anomaliesExpanded;
    el.btnToggleAnomalies.textContent = state.anomaliesExpanded ? 'Hide List' : 'Show List';
    if (!state.anomaliesExpanded) return;

    el.anomaliesTbody.innerHTML = state.anomalies.length === 0
      ? '<tr><td colspan="6" style="text-align:center;color:#64748b;padding:16px;">No anomaly rows.</td></tr>'
      : state.anomalies.map(({ record, reasons }) => `
      <tr>
        <td><span class="source-tag">${escapeHtml(record.sourceFile)}</span></td>
        <td class="num">${record.sourceRow}</td>
        <td>${escapeHtml(reasons.join('; '))}</td>
        <td>${escapeHtml(record.type === '—' ? '' : record.type)}</td>
        <td><span class="coin-pill">${escapeHtml(record.coin)}</span></td>
        <td class="num">${escapeHtml(record.amountPlain || '')}</td>
      </tr>
    `).join('');

    el.gapsTbody.innerHTML = state.timeGaps.length === 0
      ? '<tr><td colspan="4" style="text-align:center;color:#64748b;padding:16px;">No gaps over ' + GAP_THRESHOLD_DAYS + ' days.</td></tr>'
      : state.timeGaps.map(g => `
      <tr>
        <td><span class="source-tag">${escapeHtml(g.sourceFile)}</span></td>
        <td class="mono">${escapeHtml(formatUtcMs(g.fromMs, 0))} UTC</td>
        <td class="mono">${escapeHtml(formatUtcMs(g.toMs, 0))} UTC</td>
        <td class="num">${g.days}</td>
      </tr>
    `).join('');
  }

  function downloadAnomaliesCsv() {
    const total = state.anomalies.length + state.timeGaps.length;
    if (total === 0) {
      showToast('No anomalies or gaps to download');
      return;
    }
    const header = ['Kind', 'Source_File', 'Source_Row', 'Reason', 'Type', 'Coin', 'Amount', 'Gap_From_UTC', 'Gap_To_UTC', 'Gap_Days'];
    const lines = [header.map(escapeCsvCell).join(',')];
    for (const { record, reasons } of state.anomalies) {
      lines.push(['anomaly', record.sourceFile, record.sourceRow, reasons.join('; '),
        record.type === '—' ? '' : record.type, record.coin, record.amountPlain || '', '', '', '']
        .map(escapeCsvCell).join(','));
    }
    for (const g of state.timeGaps) {
      lines.push(['possible_gap', g.sourceFile, '', `No records for ${g.days} days (over ${GAP_THRESHOLD_DAYS}-day threshold; may be normal inactivity)`,
        '', '', '', formatUtcMs(g.fromMs, 0), formatUtcMs(g.toMs, 0), g.days]
        .map(escapeCsvCell).join(','));
    }
    const stamp = formatUtcMs(Date.now(), 8).slice(0, 10).replace(/-/g, '');
    downloadCsvText(lines, `anomalies_report_${total}_${stamp}.csv`);
    showToast(`Downloaded anomalies report (${state.anomalies.length} anomaly rows, ${state.timeGaps.length} possible gaps)`);
  }

  function renderAll() {
    renderStats();
    renderFileCards();
    renderSummary();
    renderDetailTable();
    renderDuplicates();
    renderAnomalies();
  }

  /* -------------------------------------------------------------------------- */
  /*  导出 UTF-8 BOM CSV（Excel 打开零乱码）                                      */
  /* -------------------------------------------------------------------------- */

  function escapeCsvCell(value) {
    let str = String(value ?? '');
    // CSV formula injection guard: preserve plain signed numbers (decimals & scientific notation),
    // neutralize non-numeric values starting with =, +, -, @, Tab, CR, LF, or leading whitespace before =, +, -, @.
    const isPlainNumber = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(str);
    const isDangerousFormula = !isPlainNumber && (
      /^[=+\-@\t\r\n]/.test(str) ||
      /^[\s\u00a0]+[=+\-@]/.test(str)
    );
    if (isDangerousFormula) {
      str = `'${str}`;
    }
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function sampleOnlyLoaded() {
    return state.files.length > 0 && state.files.every(f => f.isSample);
  }

  function downloadCsvRows(allRows, filenamePrefix, limit) {
    const { rows, excluded } = selectExportRows(allRows, limit);
    if (rows.length === 0) {
      showToast(excluded > 0
        ? `No valid rows to export; ${excluded} anomaly row${excluded === 1 ? '' : 's'} excluded`
        : 'No valid rows to export');
      return;
    }

    const header = ['Time', 'Timezone', 'Type', 'Coin', 'Amount', 'Fee', 'Fee_Coin', 'TxHash', 'Source_File'];
    const lines = [header.map(escapeCsvCell).join(',')];

    for (const r of rows) {
      lines.push([
        getDisplayTime(r),
        state.timezone,
        r.type === '—' ? '' : r.type,
        r.coin,
        r.amountPlain,
        r.hasFee ? r.feePlain : '0',
        r.hasFee ? r.feeCoin : '',
        r.txHash,
        r.sourceFile
      ].map(escapeCsvCell).join(','));
    }

    // Include UTF-8 BOM (\uFEFF) so Microsoft Excel opens the file without garbled text
    const bom = '\uFEFF';
    const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = formatUtcMs(Date.now(), 8).slice(0, 10).replace(/-/g, '');
    a.href = url;
    a.download = `${sampleOnlyLoaded() ? 'sample_' : ''}${filenamePrefix}${rows.length}_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(`Exported ${rows.length} row${rows.length === 1 ? '' : 's'} (UTF-8 BOM, Excel-ready)`
      + (excluded > 0 ? `; excluded ${excluded} anomaly row${excluded === 1 ? '' : 's'}` : ''));
  }

  /* -------------------------------------------------------------------------- */
  /*  [2026-12-27] 税务模板导出：Koinly Universal / CoinLedger Universal        */
  /*  把账本腿配成交易；配不上/异常行不进税务文件，进异常清单，不猜测分类。        */
  /* -------------------------------------------------------------------------- */

  function taxAbsPlain(record) {
    const dec = record.amountDec && record.amountDec.valid
      ? absDecimal(record.amountDec)
      : absDecimal(parseDecimal(record.amountPlain));
    return dec.valid ? decimalToPlain(dec) : '';
  }

  function taxSign(record) {
    const dec = record.amountDec && record.amountDec.valid
      ? record.amountDec
      : parseDecimal(record.amountPlain);
    if (!dec.valid || dec.scaled === 0n) return 0;
    return dec.scaled > 0n ? 1 : -1;
  }

  function taxCombineFees(legs, anomalies) {
    const feeLegs = legs.filter(r => r.hasFee && r.feeCoin);
    if (feeLegs.length === 0) return { feeAmount: '', feeCoin: '' };
    const first = feeLegs[0];
    if (feeLegs.length === 1) return { feeAmount: first.feePlain, feeCoin: first.feeCoin };
    if (feeLegs.every(r => r.feeCoin === first.feeCoin)) {
      let total = { scaled: 0n, scale: 0, valid: true };
      for (const r of feeLegs) total = addDecimal(total, absDecimal(parseDecimal(r.feePlain)));
      return { feeAmount: decimalToPlain(total), feeCoin: first.feeCoin };
    }
    // 两腿手续费币种不同：模板只能填一笔，取第一笔，其余记入异常清单注明
    for (const extra of feeLegs.slice(1)) {
      anomalies.push({
        sourceFile: extra.sourceFile,
        sourceRow: extra.sourceRow,
        reason: `fee currency mismatch: kept first fee ${first.feePlain} ${first.feeCoin}, dropped fee ${extra.feePlain} ${extra.feeCoin}`,
        type: extra.type,
        coin: extra.coin,
        amount: extra.amountPlain
      });
    }
    return { feeAmount: first.feePlain, feeCoin: first.feeCoin };
  }

  function buildTaxTransactions(rows) {
    const transactions = [];
    const anomalies = [];
    const tradeLegs = []; // 待配对的交易腿（无 quote 信息）

    const pushAnomaly = (r, reason) => anomalies.push({
      sourceFile: r.sourceFile,
      sourceRow: r.sourceRow,
      reason,
      type: r.type,
      coin: r.coin,
      amount: r.amountPlain
    });

    const pushTx = (legs, fields) => {
      const fee = taxCombineFees(legs, anomalies);
      const types = [...new Set(legs.map(r => r.type).filter(t => t && t !== '—'))];
      transactions.push({
        epochMs: legs[0].epochMs,
        dateUtc: formatUtcMs(legs[0].epochMs, 0),
        sentAmount: '', sentCoin: '',
        receivedAmount: '', receivedCoin: '',
        feeAmount: fee.feeAmount, feeCoin: fee.feeCoin,
        label: '',
        coinLedgerType: 'Trade',
        description: `${legs[0].sourceFile} ${types.join('/')}`.trim(),
        txHash: (legs.find(r => r.txHash) || {}).txHash || '',
        sourceFile: legs[0].sourceFile,
        ...fields
      });
    };

    for (const r of rows) {
      const type = String(r.type || '');
      const sign = taxSign(r);

      if (!r.timeValid) { pushAnomaly(r, 'invalid time'); continue; }
      if (!r.coin || r.coin === 'UNKNOWN') { pushAnomaly(r, 'unknown coin'); continue; }
      if (sign === 0) { pushAnomaly(r, 'invalid or zero amount'); continue; }

      // Binance 账单独立 Fee 行：手续费已在汇总里，不单独成交易
      if (/fee/i.test(type) && !/buy|sell|deposit|withdraw/i.test(type)) {
        pushAnomaly(r, 'fee-only row');
        continue;
      }

      const isIncome = /staking|yield|reward|airdrop|interest|income|earn|dividend/i.test(type);
      if (isIncome) {
        if (sign < 0) { pushAnomaly(r, 'income type with negative amount'); continue; }
        const isAirdrop = /airdrop/i.test(type);
        const isStaking = /staking|yield/i.test(type);
        pushTx([r], {
          receivedAmount: taxAbsPlain(r), receivedCoin: r.coin,
          label: isAirdrop ? 'airdrop' : (/interest/i.test(type) ? 'interest' : 'reward'),
          coinLedgerType: isAirdrop ? 'Airdrop' : (isStaking ? 'Staking' : 'Income')
        });
        continue;
      }

      const isTrade = /\bbuy\b|\bsell\b|trade|swap|convert|exchange/i.test(type);
      if (isTrade) {
        // Binance 现货单腿：用 quoteCoin/quoteAmountPlain 补计价币腿
        if (r.quoteCoin && r.quoteAmountPlain && r.quoteCoin !== r.coin) {
          const isBuy = /buy/i.test(type) || sign > 0;
          pushTx([r], isBuy
            ? { sentAmount: r.quoteAmountPlain, sentCoin: r.quoteCoin, receivedAmount: taxAbsPlain(r), receivedCoin: r.coin }
            : { sentAmount: taxAbsPlain(r), sentCoin: r.coin, receivedAmount: r.quoteAmountPlain, receivedCoin: r.quoteCoin });
        } else {
          tradeLegs.push(r);
        }
        continue;
      }

      // 非交易类：Deposit/Transfer in/正数 -> Received；Withdrawal/负数 -> Sent
      if (sign > 0) {
        pushTx([r], {
          receivedAmount: taxAbsPlain(r), receivedCoin: r.coin,
          coinLedgerType: 'Deposit'
        });
      } else {
        pushTx([r], {
          sentAmount: taxAbsPlain(r), sentCoin: r.coin,
          coinLedgerType: 'Withdrawal'
        });
      }
    }

    // 交易腿配对：同 sourceFile + 同 epochMs，正腿=Received，负腿=Sent，币种须不同
    const groups = new Map();
    for (const r of tradeLegs) {
      const key = `${r.sourceFile}|${r.epochMs}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    for (const legs of groups.values()) {
      const positives = legs.filter(r => taxSign(r) > 0);
      const negatives = legs.filter(r => taxSign(r) < 0);
      const usedNeg = new Set();
      const pairedPos = new Set();
      for (const pos of positives) {
        const neg = negatives.find(n => !usedNeg.has(n) && n.coin !== pos.coin);
        if (!neg) continue;
        usedNeg.add(neg);
        pairedPos.add(pos);
        pushTx([pos, neg], {
          sentAmount: taxAbsPlain(neg), sentCoin: neg.coin,
          receivedAmount: taxAbsPlain(pos), receivedCoin: pos.coin
        });
      }
      for (const r of legs) {
        if (!pairedPos.has(r) && !usedNeg.has(r)) pushAnomaly(r, 'unpaired trade leg');
      }
    }

    transactions.sort((a, b) => a.epochMs - b.epochMs);
    return { transactions, anomalies };
  }

  function taxPlatform(sourceFile) {
    const name = String(sourceFile || '').toLowerCase();
    if (name.includes('binance')) return 'Binance';
    if (name.includes('okx')) return 'OKX';
    return '';
  }

  function formatCoinLedgerDate(epochMs) {
    const d = new Date(epochMs);
    return `${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}/${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
  }

  function downloadCsvText(lines, filename) {
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportTaxCsv(kind) {
    const rows = state.validRows.slice(0, FREE_EXPORT_LIMIT);
    if (rows.length === 0) {
      showToast('No valid rows to export');
      return;
    }
    const { transactions, anomalies } = buildTaxTransactions(rows);
    const stamp = formatUtcMs(Date.now(), 8).slice(0, 10).replace(/-/g, '');

    if (transactions.length > 0) {
      let lines;
      if (kind === 'koinly') {
        const header = ['Date', 'Sent Amount', 'Sent Currency', 'Received Amount', 'Received Currency', 'Fee Amount', 'Fee Currency', 'Net Worth Amount', 'Net Worth Currency', 'Label', 'Description', 'TxHash'];
        lines = [header.map(escapeCsvCell).join(',')];
        for (const t of transactions) {
          lines.push([
            t.dateUtc, t.sentAmount, t.sentCoin, t.receivedAmount, t.receivedCoin,
            t.feeAmount, t.feeCoin, '', '', t.label, t.description, t.txHash
          ].map(escapeCsvCell).join(','));
        }
      } else {
        const header = ['Date (UTC)', 'Platform (Optional)', 'Asset Sent', 'Amount Sent', 'Asset Received', 'Amount Received', 'Fee Currency (Optional)', 'Fee Amount (Optional)', 'Type', 'Description (Optional)', 'TxHash (Optional)'];
        lines = [header.map(escapeCsvCell).join(',')];
        for (const t of transactions) {
          lines.push([
            formatCoinLedgerDate(t.epochMs), taxPlatform(t.sourceFile),
            t.sentCoin, t.sentAmount, t.receivedCoin, t.receivedAmount,
            t.feeCoin, t.feeAmount, t.coinLedgerType, t.description, t.txHash
          ].map(escapeCsvCell).join(','));
        }
      }
      downloadCsvText(lines, `${sampleOnlyLoaded() ? 'sample_' : ''}${kind}_${transactions.length}_${stamp}.csv`);
    }

    if (anomalies.length > 0) {
      const header = ['Source_File', 'Source_Row', 'Reason', 'Type', 'Coin', 'Amount'];
      const lines = [header.map(escapeCsvCell).join(',')];
      for (const a of anomalies) {
        lines.push([a.sourceFile, a.sourceRow, a.reason, a.type, a.coin, a.amount].map(escapeCsvCell).join(','));
      }
      downloadCsvText(lines, `${sampleOnlyLoaded() ? 'sample_' : ''}anomalies_${anomalies.length}_${stamp}.csv`);
    }

    const name = kind === 'koinly' ? 'Koinly' : 'CoinLedger';
    showToast(anomalies.length > 0
      ? `Exported ${transactions.length} ${name} transaction${transactions.length === 1 ? '' : 's'}; ${anomalies.length} skipped (see anomalies file)`
      : `Exported ${transactions.length} ${name} transaction${transactions.length === 1 ? '' : 's'}`);
  }

  function exportFreeCsv() {
    // 先排除异常行再取前 FREE_EXPORT_LIMIT 行（见 selectExportRows）
    downloadCsvRows(state.validRows, 'cleaned_ledger_top', FREE_EXPORT_LIMIT);
  }

  function exportAllCsv() {
    downloadCsvRows(state.validRows, 'cleaned_ledger_all_');
  }

  let cachedProActive = false; // 直查 pro_entitlements / 核销成功后的本地缓存

  function updateProExportButton() {
    const auth = window.csvCleanerAuth;
    const isProActive = cachedProActive ||
      Boolean(auth && typeof auth.isPro === 'function' && auth.isPro());
    const pill = el.btnExportPro.querySelector('.pro-pill');
    if (pill) {
      pill.textContent = isProActive ? 'UNLOCKED' : 'PRO';
    }
    el.btnExportPro.title = isProActive
      ? 'Pro active: export all cleaned rows'
      : 'One-time unlock to export all rows';
  }

  async function handleProExportClick() {
    const auth = window.csvCleanerAuth;
    if (!auth || !auth.isSignedIn()) {
      openProModal();
      return;
    }

    el.btnExportPro.disabled = true;
    try {
      // Re-verify live entitlement from Supabase before full export (fail-closed)
      const activePro = typeof auth.refreshEntitlement === 'function'
        ? await auth.refreshEntitlement()
        : (await checkProEntitlementDirect()) ||
          Boolean(typeof auth.isPro === 'function' && auth.isPro());

      if (activePro) {
        if (state.validRows.length === 0) {
          showToast('No valid rows to export');
          return;
        }
        exportAllCsv();
      } else {
        openProModal();
      }
    } catch (err) {
      console.warn('[app.js] Failed to verify Pro entitlement:', err);
      openProModal();
    } finally {
      el.btnExportPro.disabled = false;
      updateProExportButton();
    }
  }

  /* -------------------------------------------------------------------------- */
  /*  File import & UI events                                                   */
  /* -------------------------------------------------------------------------- */

  async function handleFiles(fileList) {
    const incoming = Array.from(fileList || []).filter(f =>
      f.name.toLowerCase().endsWith('.csv') || f.type === 'text/csv'
    );

    if (incoming.length === 0) {
      showToast('Please select .csv files');
      return;
    }

    let added = 0;
    const hadSample = state.files.some(f => f.isSample);
    const realFilesBefore = state.files.filter(f => !f.isSample);
    for (const file of incoming) {
      const buffer = await file.arrayBuffer();
      const { text, encoding } = decodeBuffer(buffer);
      const { headers, rows } = parseCSV(text);
      if (headers.length === 0) {
        showToast(`${file.name} is empty and was skipped`);
        continue;
      }
      realFilesBefore.push({
        id: fileIdCounter++,
        name: file.name,
        encoding,
        headers,
        rows,
        mapping: autoDetectMapping(headers),
        detectedExchange: detectExchangeHint(headers)
      });
      added++;
    }

    if (added > 0) {
      // Real files replace sample data so sample rows can never mix into exports.
      state.files = realFilesBefore;
      processAllFiles();
      showToast(`Imported ${added} CSV file${added === 1 ? '' : 's'} locally and cleaned`
        + (hadSample ? ' (sample data cleared)' : ''));
    }
    el.fileInput.value = '';
  }


  /* Built-in sample exports for one-click trial. Synthetic data only,
     generated locally — two overlapping Binance bill exports (3 repeated
     rows) plus one OKX trading export, with one intentionally blank
     Binance row so the anomaly report has something to flag. */
  const SAMPLE_FILES = [
    {
      name: 'sample-binance-jan.csv',
      text: [
        'User_ID,UTC_Time,Account,Operation,Coin,Change,Remark',
        '1,2026-01-01 08:00:00,Spot,Deposit,USDT,10000,Sample deposit',
        '1,2026-01-02 09:00:01,Spot,Buy,BTC,0.01,',
        '1,2026-01-02 09:00:01,Spot,Buy,USDT,-650,',
        '1,2026-01-02 09:00:01,Spot,Fee,BTC,-0.00001,',
        '1,2026-01-03 10:15:22,Spot,Buy,ETH,0.5,',
        '1,2026-01-03 10:15:22,Spot,Buy,USDT,-1500,',
        '1,2026-01-03 10:15:22,Spot,Fee,ETH,-0.0005,',
        '1,2026-01-03 10:20:00,Spot,Deposit,,,Sample blank row'
      ].join('\n')
    },
    {
      name: 'sample-binance-jan-overlap.csv',
      text: [
        'User_ID,UTC_Time,Account,Operation,Coin,Change,Remark',
        '1,2026-01-02 09:00:01,Spot,Buy,BTC,0.01,',
        '1,2026-01-02 09:00:01,Spot,Buy,USDT,-650,',
        '1,2026-01-02 09:00:01,Spot,Fee,BTC,-0.00001,',
        '1,2026-01-04 11:00:00,Spot,Buy,SOL,10,',
        '1,2026-01-04 11:00:00,Spot,Buy,USDT,-1500,',
        '1,2026-01-04 11:00:00,Spot,Fee,USDT,-0.15,'
      ].join('\n')
    },
    {
      name: 'sample-okx-trading.csv',
      text: [
        'id,Order id,Time,Trade Type,Instrument,Type,Amount,Unit,PL,Fee,Position Change,Position Balance,Balance Change,Balance,Unit',
        '1001,9001,2026-01-05 09:30:00,Spot,BTC-USDT,Buy,0.02,BTC,0,-0.00002,0.02,0.02,0.01998,0.01998,BTC',
        '1001,9001,2026-01-05 09:30:00,Spot,BTC-USDT,Sell,1300,USDT,0,0,-1300,8700,-1300,8700,USDT',
        '1002,9002,2026-01-06 14:00:00,Spot,ETH-USDT,Buy,1,ETH,0,-0.001,1,1,0.999,0.999,ETH',
        '1002,9002,2026-01-06 14:00:00,Spot,ETH-USDT,Sell,3000,USDT,0,0,-3000,5700,-3000,5700,USDT',
        '1003,,2026-01-07 08:00:00,Transfer,USDT,Transfer,100,USDT,0,0,100,100,100,100,USDT'
      ].join('\n')
    }
  ];

  function loadSampleFiles() {
    const hasRealFiles = state.files.some(f => !f.isSample);
    if (hasRealFiles && !window.confirm('Load sample files? This will replace the files you have loaded.')) {
      return;
    }
    state.files = SAMPLE_FILES.map(sample => {
      const { headers, rows } = parseCSV(sample.text);
      return {
        id: fileIdCounter++,
        name: sample.name,
        isSample: true,
        encoding: 'UTF-8 (sample)',
        headers,
        rows,
        mapping: autoDetectMapping(headers),
        detectedExchange: detectExchangeHint(headers)
      };
    });
    el.searchInput.value = '';
    el.filterCrossFee.checked = false;
    state.dupsExpanded = true;
    state.anomaliesExpanded = true;
    processAllFiles();
    const cleanCount = state.validRows.filter(r => !isExportAnomalyRow(r)).length;
    showToast(`Sample loaded: ${state.rawRowCount} rows in, ${state.duplicateCount} duplicates removed, ${cleanCount} clean rows`);
    if (el.resultsArea && !el.resultsArea.hidden) {
      el.resultsArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2800);
  }

  /* Local confetti — canvas only, no external requests. Fired once when a
     payment verification newly unlocks Pro (not for already-Pro accounts). */
  function launchConfetti() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const canvas = document.createElement('canvas');
      canvas.className = 'confetti-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(canvas);
      const ctx = canvas.getContext('2d');
      if (!ctx) { canvas.remove(); return; }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = window.innerWidth, H = window.innerHeight;
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.scale(dpr, dpr);
      const colors = ['#0a84ff', '#7cc0ff', '#a78bfa', '#34d399', '#fbbf24', '#f5f7ff'];
      const pieces = Array.from({ length: 140 }, () => ({
        x: Math.random() * W,
        y: -20 - Math.random() * H * 0.35,
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 8,
        vy: 2.2 + Math.random() * 3.2,
        vx: -1.4 + Math.random() * 2.8,
        rot: Math.random() * Math.PI,
        vr: -0.12 + Math.random() * 0.24,
        color: colors[(Math.random() * colors.length) | 0]
      }));
      const start = performance.now();
      const DURATION = 2400;
      (function frame(now) {
        const t = now - start;
        ctx.clearRect(0, 0, W, H);
        ctx.globalAlpha = t > DURATION - 500 ? Math.max(0, (DURATION - t) / 500) : 1;
        for (const pc of pieces) {
          pc.x += pc.vx + Math.sin((t / 300) + pc.rot) * 0.8;
          pc.y += pc.vy;
          pc.rot += pc.vr;
          ctx.save();
          ctx.translate(pc.x, pc.y);
          ctx.rotate(pc.rot);
          ctx.fillStyle = pc.color;
          ctx.fillRect(-pc.w / 2, -pc.h / 2, pc.w, pc.h);
          ctx.restore();
        }
        if (t < DURATION) requestAnimationFrame(frame);
        else canvas.remove();
      })(start);
    } catch { /* confetti must never break the unlock flow */ }
  }

  /* -------------------------------------------------------------------------- */
  /*  Pro 付款弹窗：三网络选择 + 建订单 + TxHash 核销（Supabase Edge Function）   */
  /* -------------------------------------------------------------------------- */

  let paymentState = paymentStateReducer(null, { type: 'reset' });
  let paymentCountdownTimer = null;
  let paymentClient = null; // 懒创建的 supabase client（与 auth.js 同一份配置）

  // auth.js 只暴露 window.csvCleanerAuth（getSession/isSignedIn/openAuthModal），
  // 不暴露 client；这里用同一份 CSV_CLEANER_SUPABASE_CONFIG + 相同初始化参数建 client，
  // 会话从同一 localStorage 读取，functions.invoke 会自动带上登录 JWT。
  function getPaymentClient() {
    if (paymentClient) return paymentClient;
    const cfg = window.CSV_CLEANER_SUPABASE_CONFIG || {};
    const url = String(cfg.url || '').trim();
    const key = String(cfg.publishableKey || '').trim();
    if (!url || !key || /^sb_secret_/i.test(key) ||
        url.includes('YOUR_SUPABASE_URL') || key.includes('YOUR_SUPABASE_PUBLISHABLE_KEY') ||
        !window.supabase || typeof window.supabase.createClient !== 'function') {
      return null;
    }
    paymentClient = window.supabase.createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    return paymentClient;
  }

  // auth.js 未提供 refreshEntitlement 时的兜底：直查现有 pro_entitlements 表
  // （plan='lifetime' 且 status='active' 才算开通；RLS 只允许读自己行）
  async function checkProEntitlementDirect() {
    try {
      const client = getPaymentClient();
      if (!client) return false;
      const { data: sessionData } = await client.auth.getSession();
      const userId = sessionData && sessionData.session && sessionData.session.user
        ? sessionData.session.user.id : null;
      if (!userId) return false;
      const { data, error } = await client
        .from('pro_entitlements')
        .select('id')
        .eq('user_id', userId)
        .eq('plan', 'lifetime')
        .eq('status', 'active')
        .limit(1)
        .maybeSingle();
      if (error) return false;
      cachedProActive = Boolean(data);
      return cachedProActive;
    } catch {
      return false;
    }
  }

  function setPaymentStatus(message, kind) {
    if (!el.proPayStatus) return;
    el.proPayStatus.textContent = message || '';
    el.proPayStatus.hidden = !message;
    el.proPayStatus.dataset.kind = kind || 'info';
  }

  function renderPaymentNetwork() {
    const cfg = PAYMENT_NETWORKS[paymentState.network];
    el.proNetworkBtns.forEach(btn => {
      const active = btn.dataset.payNetwork === paymentState.network;
      btn.classList.toggle('pay-network-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (el.proNetworkLabel) el.proNetworkLabel.textContent = cfg.label;
    if (el.proAddress) el.proAddress.textContent = cfg.address;
    if (el.proAddressHint) el.proAddressHint.textContent = cfg.addressHint;
  }

  function renderPaymentOrder() {
    if (!el.proOrderInfo) return;
    const order = paymentState.order;
    clearInterval(paymentCountdownTimer);
    if (!order) {
      el.proOrderInfo.textContent = 'Creating your payment order…';
      return;
    }
    const tick = () => {
      const remainMs = new Date(order.expires_at).getTime() - Date.now();
      if (remainMs <= 0) {
        el.proOrderInfo.textContent = `Order ${order.id.slice(0, 8)} expired. Close and reopen this dialog to create a new order.`;
        clearInterval(paymentCountdownTimer);
        return;
      }
      const mins = Math.floor(remainMs / 60000);
      const secs = Math.floor((remainMs % 60000) / 1000);
      el.proOrderInfo.textContent =
        `Order ${order.id.slice(0, 8)} · Pay exactly ${PRO_PRICE_USDT} USDT · Expires in ${mins}:${String(secs).padStart(2, '0')}`;
    };
    tick();
    paymentCountdownTimer = setInterval(tick, 1000);
  }

  async function invokePaymentFunction(body) {
    const client = getPaymentClient();
    if (!client) throw new Error('supabase_not_configured');
    const { data, error } = await client.functions.invoke('verify-payment', { body });
    if (error) {
      // Edge Function 返回的业务错误在 error.context 里，尽量读出来给用户看
      let detail = '';
      try {
        if (error.context && typeof error.context.json === 'function') {
          const payload = await (typeof error.context.clone === 'function'
            ? error.context.clone()
            : error.context).json();
          if (payload) {
            const parts = [];
            if (payload.error) parts.push(payload.error);
            if (payload.message && payload.message !== payload.error) parts.push(payload.message);
            if (Array.isArray(payload.missing) && payload.missing.length) {
              parts.push(`missing: ${payload.missing.join(', ')}`);
            } else if (payload.missing) {
              parts.push(`missing: ${payload.missing}`);
            }
            detail = parts.join(': ');
          }
        }
      } catch { /* ignore */ }
      throw new Error(detail || error.message || 'request_failed');
    }
    return data;
  }

  async function ensurePaymentOrder() {
    if (paymentState.order) { renderPaymentOrder(); return; }
    renderPaymentOrder();
    try {
      const data = await invokePaymentFunction({ action: 'create_order', network: paymentState.network });
      if (data && data.status === 'already_pro') {
        setPaymentStatus('Pro is already active on this account. You can export all rows now.', 'success');
        updateProExportButton();
        return;
      }
      paymentState = paymentStateReducer(paymentState, { type: 'order_created', order: data.order });
      renderPaymentOrder();
    } catch (err) {
      console.warn('[app.js] create_order failed:', err);
      if (el.proOrderInfo) el.proOrderInfo.textContent = '';
      setPaymentStatus(`Could not create a payment order (${err && err.message ? err.message : 'unknown_error'}). Check your connection and reopen this dialog, or contact us by email below.`, 'error');
    }
  }

  function openProModal() {
    el.proModal.hidden = false;
    const auth = window.csvCleanerAuth;
    const signedIn = Boolean(auth && typeof auth.isSignedIn === 'function' && auth.isSignedIn());
    if (el.proSigninBox) el.proSigninBox.hidden = signedIn;
    if (el.proPayBox) el.proPayBox.hidden = !signedIn;
    renderPaymentNetwork();
    if (signedIn) ensurePaymentOrder();
  }

  function closeProModal() {
    el.proModal.hidden = true;
    clearInterval(paymentCountdownTimer);
  }

  async function handleVerifyPaymentClick() {
    const auth = window.csvCleanerAuth;
    if (!auth || !auth.isSignedIn()) {
      setPaymentStatus('Please sign in first, then pay and verify.', 'error');
      return;
    }
    const check = validateTxHash(paymentState.network, el.proTxHashInput ? el.proTxHashInput.value : '');
    if (!check.ok) {
      setPaymentStatus(paymentState.network === 'trc20'
        ? 'That does not look like a TRC20 TxHash (64 hex characters, no 0x prefix).'
        : 'That does not look like a valid TxHash for this network (0x + 64 hex characters).', 'error');
      return;
    }
    if (!paymentState.order) {
      await ensurePaymentOrder();
      if (!paymentState.order) return;
    }
    paymentState = paymentStateReducer(paymentState, { type: 'verify_started' });
    el.btnVerifyPayment.disabled = true;
    setPaymentStatus('Verifying on-chain…', 'info');
    try {
      const data = await invokePaymentFunction({
        action: 'verify',
        order_id: paymentState.order.id,
        tx_hash: check.normalized
      });
      const status = data && data.status;
      if (status === 'paid') {
        paymentState = paymentStateReducer(paymentState, { type: 'verify_result', status: 'paid' });
        setPaymentStatus('Payment verified. Pro is unlocked for this account — export all rows now.', 'success');
        cachedProActive = true;
        if (typeof auth.refreshEntitlement === 'function') await auth.refreshEntitlement();
        updateProExportButton();
        updateProExportButton();
        showToast('Pro unlocked');
        launchConfetti();
      } else if (status === 'pending') {
        setPaymentStatus('Transaction found but not confirmed enough yet. Wait about a minute, then click verify again.', 'info');
      } else if (status === 'underpaid') {
        setPaymentStatus(`Received ${data.paid_amount_usdt} USDT so far; ${data.remaining_usdt} USDT still needed. Send the difference, then submit the new TxHash.`, 'error');
      } else {
        const detail = data && [data.error, data.message].filter(Boolean).join(': ');
        setPaymentStatus(detail
          ? `Verification failed (${detail}). Double-check the network and TxHash, or contact us by email below.`
          : 'Verification failed. Double-check the network and TxHash, or contact us by email below.', 'error');
      }
    } catch (err) {
      console.warn('[app.js] verify-payment failed:', err);
      setPaymentStatus(`Verification request failed (${err.message}). Wait a moment and try again, or contact us by email below.`, 'error');
    } finally {
      el.btnVerifyPayment.disabled = false;
    }
  }

  const copyBtnTimers = new WeakMap();

  function flashButtonCopied(btn) {
    if (!btn) return;
    if (!btn.dataset.originalLabel) {
      btn.dataset.originalLabel = btn.textContent;
    }
    btn.textContent = 'Copied!';
    clearTimeout(copyBtnTimers.get(btn));
    const timer = setTimeout(() => {
      btn.textContent = btn.dataset.originalLabel;
    }, 1800);
    copyBtnTimers.set(btn, timer);
  }

  async function copyText(text, successMsg, buttonEl) {
    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (copied) {
      flashButtonCopied(buttonEl);
      showToast(successMsg);
    }
  }

  // 事件绑定
  el.dropZone.addEventListener('click', () => el.fileInput.click());
  el.dropZone.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      el.fileInput.click();
    }
  });
  el.fileInput.addEventListener('change', e => handleFiles(e.target.files));
  if (el.btnSample) el.btnSample.addEventListener('click', loadSampleFiles);

  ['dragenter', 'dragover'].forEach(evt => {
    el.dropZone.addEventListener(evt, e => {
      e.preventDefault();
      el.dropZone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach(evt => {
    el.dropZone.addEventListener(evt, e => {
      e.preventDefault();
      el.dropZone.classList.remove('drag-over');
    });
  });
  el.dropZone.addEventListener('drop', e => {
    handleFiles(e.dataTransfer.files);
  });

  // 防止文件拖到页面空白处直接打开
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  el.timezoneSelect.addEventListener('change', e => {
    state.timezone = e.target.value;
    renderStats();
    renderDetailTable();
  });

  el.sortSelect.addEventListener('change', e => {
    state.sortOrder = e.target.value;
    processAllFiles();
  });

  el.thTime.addEventListener('click', () => {
    state.sortOrder = state.sortOrder === 'asc' ? 'desc' : 'asc';
    el.sortSelect.value = state.sortOrder;
    processAllFiles();
  });
  el.thTime.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      state.sortOrder = state.sortOrder === 'asc' ? 'desc' : 'asc';
      el.sortSelect.value = state.sortOrder;
      processAllFiles();
    }
  });

  el.btnMerge.addEventListener('click', () => {
    processAllFiles();
    showToast(`Merged ${state.rawRowCount} rows; removed ${state.duplicateCount} duplicate${state.duplicateCount === 1 ? '' : 's'}`);
  });

  el.btnClear.addEventListener('click', () => {
    state.files = [];
    el.searchInput.value = '';
    el.filterCrossFee.checked = false;
    state.dupsExpanded = false;
    state.anomaliesExpanded = false;
    processAllFiles();
    showToast('Cleared all local data');
  });

  el.btnToggleMapping.addEventListener('click', () => {
    state.mappingExpanded = !state.mappingExpanded;
    renderFileCards();
  });

  el.btnToggleDups.addEventListener('click', () => {
    state.dupsExpanded = !state.dupsExpanded;
    renderDuplicates();
  });

  if (el.btnToggleAnomalies) el.btnToggleAnomalies.addEventListener('click', () => {
    state.anomaliesExpanded = !state.anomaliesExpanded;
    renderAnomalies();
  });

  if (el.btnDownloadAnomalies) el.btnDownloadAnomalies.addEventListener('click', downloadAnomaliesCsv);

  // Manual column mapping override & single-file removal (event delegation)
  el.fileCards.addEventListener('change', e => {
    const sel = e.target.closest('select[data-file-id]');
    if (!sel) return;
    const fileId = Number(sel.dataset.fileId);
    const fieldKey = sel.dataset.fieldKey;
    const file = state.files.find(f => f.id === fileId);
    if (!file) return;
    file.mapping[fieldKey] = Number(sel.value);
    processAllFiles();
    showToast(`Updated column mapping for ${file.name}`);
  });

  el.fileCards.addEventListener('click', e => {
    const btn = e.target.closest('button[data-remove-id]');
    if (!btn) return;
    const fileId = Number(btn.dataset.removeId);
    state.files = state.files.filter(f => f.id !== fileId);
    processAllFiles();
    showToast('Removed file');
  });

  // Filter & click-to-copy TxHash
  el.searchInput.addEventListener('input', renderDetailTable);
  el.filterCrossFee.addEventListener('change', renderDetailTable);
  el.detailTbody.addEventListener('click', e => {
    const hashEl = e.target.closest('[data-copy]');
    if (!hashEl) return;
    copyText(hashEl.dataset.copy, 'Copied full TxHash');
  });

  // Export & PRO modal
  el.btnExportFree.addEventListener('click', exportFreeCsv);
  if (el.btnExportKoinly) el.btnExportKoinly.addEventListener('click', () => exportTaxCsv('koinly'));
  if (el.btnExportCoinLedger) el.btnExportCoinLedger.addEventListener('click', () => exportTaxCsv('coinledger'));
  el.btnExportPro.addEventListener('click', handleProExportClick);
  window.addEventListener('csv-cleaner:auth-change', updateProExportButton);
  el.btnCloseModal.addEventListener('click', closeProModal);
  el.btnModalOk.addEventListener('click', closeProModal);
  el.btnCopyAddress.addEventListener('click', () => {
    copyText(paymentAddressFor(paymentState.network), 'Copied deposit address', el.btnCopyAddress);
  });
  el.proNetworkBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      paymentState = paymentStateReducer(paymentState, { type: 'select_network', network: btn.dataset.payNetwork });
      setPaymentStatus('');
      renderPaymentNetwork();
      const auth = window.csvCleanerAuth;
      if (auth && auth.isSignedIn()) ensurePaymentOrder();
    });
  });
  if (el.btnProSignin) el.btnProSignin.addEventListener('click', () => {
    const auth = window.csvCleanerAuth;
    closeProModal();
    if (auth && typeof auth.openAuthModal === 'function') auth.openAuthModal();
  });
  if (el.btnVerifyPayment) el.btnVerifyPayment.addEventListener('click', handleVerifyPaymentClick);
  // 登录状态变化后若弹窗开着，刷新为付款视图
  window.addEventListener('csv-cleaner:auth-change', () => {
    if (!el.proModal.hidden) openProModal();
  });
  el.btnCopyEmail.addEventListener('click', () => {
    copyText(el.proEmail.textContent.trim(), 'Copied contact email');
  });
  el.proModal.addEventListener('click', e => {
    if (e.target === el.proModal) closeProModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !el.proModal.hidden) closeProModal();
  });

  // 初始化
  renderAll();
})();
