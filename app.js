(() => {
  'use strict';

  const FREE_EXPORT_LIMIT = 50;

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
    btnExportPro: document.getElementById('btn-export-pro'),
    dupsPanel: document.getElementById('dups-panel'),
    dupsCountBadge: document.getElementById('dups-count-badge'),
    btnToggleDups: document.getElementById('btn-toggle-dups'),
    dupsTableWrap: document.getElementById('dups-table-wrap'),
    dupsTbody: document.getElementById('dups-tbody'),
    proModal: document.getElementById('pro-modal'),
    btnCloseModal: document.getElementById('btn-close-modal'),
    btnModalOk: document.getElementById('btn-modal-ok'),
    btnCopyAddress: document.getElementById('btn-copy-address'),
    proAddress: document.getElementById('pro-address'),
    btnCopyEmail: document.getElementById('btn-copy-email'),
    proEmail: document.getElementById('pro-email'),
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

  function processAllFiles() {
    const seenKeys = new Map();
    const validRows = [];
    const duplicateRows = [];
    let rawRowCount = 0;
    let crossFeeCount = 0;

    for (const file of state.files) {
      const m = file.mapping;
      for (let rowIdx = 0; rowIdx < file.rows.length; rowIdx++) {
        rawRowCount++;
        const row = file.rows[rowIdx];

        const rawTime = m.time >= 0 ? (row[m.time] ?? '').trim() : '';
        const rawType = m.type >= 0 ? (row[m.type] ?? '').trim() : '';
        const rawCoin = m.coin >= 0 ? (row[m.coin] ?? '').trim().toUpperCase() : '';
        const rawAmount = m.amount >= 0 ? (row[m.amount] ?? '').trim() : '';
        const rawFee = m.fee >= 0 ? (row[m.fee] ?? '').trim() : '';
        const rawFeeCoin = m.feeCoin >= 0 ? (row[m.feeCoin] ?? '').trim().toUpperCase() : '';
        const rawTxHash = m.txHash >= 0 ? (row[m.txHash] ?? '').trim() : '';

        const timeObj = parseTimestamp(rawTime);
        const amountDec = parseDecimal(rawAmount);
        const feeDec = absDecimal(parseDecimal(rawFee));
        const hasFee = feeDec.valid && feeDec.scaled > 0n;
        const effectiveFeeCoin = hasFee ? (rawFeeCoin || rawCoin) : (rawFeeCoin || '');
        const isCrossFee = hasFee && rawCoin !== '' && effectiveFeeCoin !== rawCoin;

        // 去重键：TxHash + UTC时间(YYYY-MM-DD HH:MM:SS) + 币种 + 数量
        const normTx = rawTxHash.toLowerCase();
        const normTimeKey = timeObj.valid ? timeObj.utcStr : rawTime;
        const normAmtKey = amountDec.valid ? decimalToPlain(amountDec) : rawAmount;
        const dedupKey = `${normTx}|${normTimeKey}|${rawCoin}|${normAmtKey}`;

        const record = {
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
          sourceFile: file.name,
          sourceRow: rowIdx + 2, // 含表头行号，方便溯源
          dedupKey
        };

        if (seenKeys.has(dedupKey)) {
          const original = seenKeys.get(dedupKey);
          duplicateRows.push({
            record,
            originalRef: `${original.sourceFile} #${original.sourceRow}`
          });
        } else {
          seenKeys.set(dedupKey, record);
          validRows.push(record);
          if (isCrossFee) crossFeeCount++;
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

    el.btnExportFree.textContent = state.validRows.length > FREE_EXPORT_LIMIT
      ? 'Export First 50 Rows (Free)'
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

    const freeNote = state.validRows.length > FREE_EXPORT_LIMIT
      ? `Free export saves the first ${FREE_EXPORT_LIMIT} rows out of ${state.validRows.length}.`
      : `All ${state.validRows.length} rows fit within the 50-row free export.`;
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

  function renderAll() {
    renderStats();
    renderFileCards();
    renderSummary();
    renderDetailTable();
    renderDuplicates();
  }

  /* -------------------------------------------------------------------------- */
  /*  导出 UTF-8 BOM CSV（Excel 打开零乱码）                                      */
  /* -------------------------------------------------------------------------- */

  function escapeCsvCell(value) {
    let str = String(value ?? '');
    // 基础 CSV 公式注入防护（保留合法正负数）
    const isNumber = /^[+-]?\d+(?:\.\d+)?$/.test(str);
    if (!isNumber && /^[=@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportFreeCsv() {
    if (state.validRows.length === 0) {
      showToast('No valid rows to export');
      return;
    }

    const slice = state.validRows.slice(0, FREE_EXPORT_LIMIT);
    const header = ['Time', 'Timezone', 'Type', 'Coin', 'Amount', 'Fee', 'Fee_Coin', 'TxHash', 'Source_File'];
    const lines = [header.map(escapeCsvCell).join(',')];

    for (const r of slice) {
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
    a.download = `cleaned_ledger_top${slice.length}_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(`Exported ${slice.length} row${slice.length === 1 ? '' : 's'} (UTF-8 BOM, Excel-ready)`);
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
    for (const file of incoming) {
      const buffer = await file.arrayBuffer();
      const { text, encoding } = decodeBuffer(buffer);
      const { headers, rows } = parseCSV(text);
      if (headers.length === 0) {
        showToast(`${file.name} is empty and was skipped`);
        continue;
      }
      state.files.push({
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
      processAllFiles();
      showToast(`Imported ${added} CSV file${added === 1 ? '' : 's'} locally and cleaned`);
    }
    el.fileInput.value = '';
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2800);
  }

  function openProModal() {
    el.proModal.hidden = false;
  }

  function closeProModal() {
    el.proModal.hidden = true;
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
  el.btnExportPro.addEventListener('click', openProModal);
  el.btnCloseModal.addEventListener('click', closeProModal);
  el.btnModalOk.addEventListener('click', closeProModal);
  el.btnCopyAddress.addEventListener('click', () => {
    copyText(el.proAddress.textContent.trim(), 'Copied deposit address', el.btnCopyAddress);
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
