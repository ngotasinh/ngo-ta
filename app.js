// Shared script for every page. Each page opts in through data attributes on
// <main>, so the HTML carries no inline script:
//   data-page="home"                         → live totals band
//   data-page="list" data-source="x.json"    → contributor table + daily chart
//   data-page="finance"                      → finance dashboard
// All data is inserted with textContent, never as HTML.

(() => {
  "use strict";

  const nf = new Intl.NumberFormat("vi-VN");
  const SVG_NS = "http://www.w3.org/2000/svg";
  const root = document.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- helpers ---------- */

  const $ = id => document.getElementById(id);
  const toNumber = v => (Number.isFinite(v) ? v : 0);
  const sumBy = (rows, key) => rows.reduce((s, r) => s + toNumber(r[key]), 0);

  function fetchJson(url) {
    return fetch(url).then(res => {
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return res.json();
    });
  }

  /** Signed amount; USD keeps its unit, everything else is đồng. */
  function formatAmount(value, currency = "đ") {
    const sign = value < 0 ? "−" : "";
    return `${sign}${nf.format(Math.abs(value))} ${currency === "USD" ? "USD" : "đ"}`;
  }

  /** VND + optional USD, signed (negatives are shown, not hidden). */
  function formatMixed(vnd, usd = 0) {
    const parts = [];
    if (vnd !== 0) parts.push(formatAmount(vnd));
    if (usd !== 0) parts.push(formatAmount(usd, "USD"));
    return parts.length ? parts.join(" + ") : "0 đ";
  }

  /** Short form for tight spaces: 162,99 tr */
  function formatShort(vnd) {
    const abs = Math.abs(vnd);
    const sign = vnd < 0 ? "−" : "";
    if (abs >= 1e9) return `${sign}${(abs / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tỷ`;
    if (abs >= 1e6) return `${sign}${(abs / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tr`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toLocaleString("vi-VN", { maximumFractionDigits: 0 })} k`;
    return formatAmount(vnd);
  }

  const pct = r => `${(r * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

  /** "dd-mm-yyyy" → sortable yyyymmdd (0 if malformed). */
  function dateKey(s) {
    const m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(String(s ?? "").trim());
    return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : 0;
  }

  /** Case- and diacritic-insensitive text for Vietnamese search. */
  function normalize(s) {
    return String(s ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/g, "d").replace(/Đ/g, "D")
      .toLowerCase()
      .trim();
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    return node;
  }

  function bar(ratio, cls = "") {
    const track = el("div", `bar ${cls}`.trim());
    const fill = el("span");
    track.appendChild(fill);
    requestAnimationFrame(() => { fill.style.width = `${Math.max(0, Math.min(1, ratio)) * 100}%`; });
    return track;
  }

  /** Animate a number from 0 to target, rendering through `render`. */
  function countUp(node, target, render, duration = 900) {
    if (reduceMotion || !target) { node.textContent = render(target); return; }
    const start = performance.now();
    const step = now => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = render(p < 1 ? Math.round(target * eased) : target);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- theme ---------- */

  function initTheme() {
    const btn = $("theme-toggle");
    const meta = document.querySelector('meta[name="theme-color"]');

    function apply(theme, persist) {
      root.setAttribute("data-theme", theme);
      if (btn) {
        btn.setAttribute("aria-pressed", String(theme === "dark"));
        btn.setAttribute("aria-label", theme === "dark" ? "Bật giao diện sáng" : "Bật giao diện tối");
      }
      if (meta) meta.setAttribute("content", theme === "dark" ? "#14100E" : "#FAF7F2");
      if (persist) { try { localStorage.setItem("theme", theme); } catch (e) { /* ignore */ } }
    }

    apply(root.getAttribute("data-theme") || "light", false);

    btn?.addEventListener("click", () => {
      if (!reduceMotion) {
        root.classList.add("theme-anim");
        setTimeout(() => root.classList.remove("theme-anim"), 450);
      }
      apply(root.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
    });

    // Follow the OS setting until the viewer picks a theme themselves
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", e => {
      let saved = null;
      try { saved = localStorage.getItem("theme"); } catch (err) { /* ignore */ }
      if (!saved) apply(e.matches ? "dark" : "light", false);
    });
  }

  /* ---------- scroll reveal ---------- */

  function initReveal() {
    if (reduceMotion || !("IntersectionObserver" in window)) return;
    const targets = document.querySelectorAll(
      "main .kpi, main > .panel, main > .callout, .split > .panel, .stat-band, .intro, .value-card, .link-card"
    );
    root.classList.add("reveal-on");

    const io = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const node = entry.target;
        node.classList.add("in");
        io.unobserve(node);
        // drop the reveal class afterwards so hover transitions aren't delayed
        const delay = parseInt(node.style.getPropertyValue("--d"), 10) || 0;
        setTimeout(() => node.classList.remove("reveal", "in"), 700 + delay);
      });
    }, { rootMargin: "0px 0px -8% 0px" });

    let group = null, index = 0;
    targets.forEach(node => {
      // stagger siblings that share a parent
      if (node.parentElement !== group) { group = node.parentElement; index = 0; }
      node.classList.add("reveal");
      node.style.setProperty("--d", `${Math.min(index++, 5) * 70}ms`);
      io.observe(node);
    });
  }

  /* ---------- finance data (shared by home + finance) ---------- */

  const INCOME_LISTS = [
    { label: "Tiền con cháu nội", url: "data.json", href: "list.html" },
    { label: "Ủng hộ làm sân", url: "data-san.json", href: "list-san.html" },
    { label: "Tiền đóng họ", url: "data-ho.json", href: "list-ho.html" }
  ];

  async function loadFinance() {
    const [lists, otherIncome, expenseData] = await Promise.all([
      Promise.all(INCOME_LISTS.map(s => fetchJson(s.url))),
      fetchJson("income-other.json"),
      fetchJson("expense-data.json")
    ]);

    const income = [
      ...INCOME_LISTS.map((s, i) => ({
        label: s.label, value: sumBy(lists[i], "money"), currency: "đ", href: s.href, count: lists[i].length
      })),
      ...otherIncome.map(r => ({ label: r.name, value: toNumber(r.money), currency: r.currency }))
    ];

    const categories = expenseData.map(cat => {
      let vnd = 0, usd = 0;
      cat.items.forEach(item => {
        const a = toNumber(item.amount);
        if (item.currency === "USD") usd += a; else vnd += a;
      });
      return { name: cat.category, items: cat.items, vnd, usd };
    });

    const incomeVND = income.filter(r => r.currency !== "USD").reduce((s, r) => s + r.value, 0);
    const incomeUSD = income.filter(r => r.currency === "USD").reduce((s, r) => s + r.value, 0);
    const expenseVND = categories.reduce((s, c) => s + c.vnd, 0);
    const expenseUSD = categories.reduce((s, c) => s + c.usd, 0);

    return {
      income, categories,
      incomeVND, incomeUSD, expenseVND, expenseUSD,
      balanceVND: incomeVND - expenseVND,
      balanceUSD: incomeUSD - expenseUSD,
      contributions: lists.reduce((s, l) => s + l.length, 0)
    };
  }

  /* ---------- home ---------- */

  function initHome() {
    loadFinance()
      .then(f => {
        countUp($("home-income"), f.incomeVND, formatShort);
        countUp($("home-expense"), f.expenseVND, formatShort);
        countUp($("home-balance"), f.balanceVND, formatShort);
        countUp($("home-count"), f.contributions, n => nf.format(n));
        $("home-income").title = formatMixed(f.incomeVND, f.incomeUSD);
        $("home-expense").title = formatMixed(f.expenseVND, f.expenseUSD);
        $("home-balance").title = formatMixed(f.balanceVND, f.balanceUSD);
      })
      .catch(err => {
        console.error("Lỗi tải dữ liệu:", err);
        ["home-income", "home-expense", "home-balance", "home-count"].forEach(id => ($(id).textContent = "—"));
      });
  }

  /* ---------- contributor list pages ---------- */

  const AVATAR_TONES = 6;

  function initials(name) {
    const words = String(name ?? "").replace(/\+.*$/, "").trim().split(/\s+/).filter(Boolean);
    return (words[words.length - 1] ?? "?").charAt(0).toUpperCase();
  }

  function tone(name) {
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h % AVATAR_TONES;
  }

  function methodOf(notice) {
    const n = normalize(notice);
    if (n === "tien mat") return { key: "cash", label: "Tiền mặt" };
    if (n === "chuyen khoan") return { key: "bank", label: "Chuyển khoản" };
    return { key: "other", label: notice ?? "" };
  }

  function initListPage(main) {
    const tbody = $("table-body");
    const search = $("search");
    const sortSelect = $("sort-select");
    const chipsBox = $("chips");
    const emptyRow = $("empty-row");
    const headers = [...document.querySelectorAll("th[data-sort]")];

    let rows = [];
    let sort = { key: "index", dir: 1 };
    let method = "all";

    const comparators = {
      index: (a, b) => a.index - b.index,
      name: (a, b) => a.name.localeCompare(b.name, "vi"),
      time: (a, b) => a.date - b.date || a.index - b.index,
      money: (a, b) => a.money - b.money || a.index - b.index
    };

    function syncSortUI() {
      headers.forEach(th => {
        th.setAttribute("aria-sort",
          th.dataset.sort === sort.key ? (sort.dir === 1 ? "ascending" : "descending") : "none");
      });
      const value = `${sort.key}:${sort.dir}`;
      if ([...sortSelect.options].some(o => o.value === value)) sortSelect.value = value;
    }

    function render() {
      const q = normalize(search.value);
      const list = rows
        .filter(r => (!q || r.search.includes(q)) && (method === "all" || r.method === method))
        .sort((a, b) => comparators[sort.key](a, b) * sort.dir);

      const fragment = document.createDocumentFragment();
      list.forEach(r => fragment.appendChild(r.tr));
      tbody.replaceChildren(fragment);

      emptyRow.hidden = list.length > 0;
      const filtered = q || method !== "all";
      const shownTotal = list.reduce((s, r) => s + r.money, 0);
      $("result-info").textContent = filtered
        ? `Hiển thị ${list.length} / ${rows.length} lượt · ${formatAmount(shownTotal)}`
        : `${rows.length} lượt đóng góp`;
    }

    function setSort(key, dir) {
      sort = { key, dir };
      syncSortUI();
      render();
    }

    headers.forEach(th => {
      th.querySelector("button").addEventListener("click", () => {
        const key = th.dataset.sort;
        setSort(key, sort.key === key ? -sort.dir : (key === "money" || key === "time" ? -1 : 1));
      });
    });

    sortSelect.addEventListener("change", () => {
      const [key, dir] = sortSelect.value.split(":");
      setSort(key, Number(dir));
    });

    let timer;
    search.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(render, 120);
    });

    function buildChips() {
      const counts = { all: rows.length, cash: 0, bank: 0 };
      rows.forEach(r => { if (r.method in counts) counts[r.method]++; });
      const defs = [["all", "Tất cả"], ["cash", "Tiền mặt"], ["bank", "Chuyển khoản"]]
        .filter(([k]) => k === "all" || counts[k] > 0);
      if (defs.length <= 2) { chipsBox.hidden = true; return; }

      defs.forEach(([key, label]) => {
        const b = el("button", "chip");
        b.type = "button";
        b.setAttribute("aria-pressed", String(key === method));
        b.append(el("span", null, label), el("span", "chip-count", nf.format(counts[key])));
        b.addEventListener("click", () => {
          method = key;
          chipsBox.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", String(c === b)));
          render();
        });
        chipsBox.appendChild(b);
      });
    }

    fetchJson(main.dataset.source)
      .then(data => {
        const max = Math.max(1, ...data.map(r => toNumber(r.money)));

        rows = data.map((row, i) => {
          const money = Number.isFinite(row.money) ? row.money : null;
          const m = methodOf(row.notice);
          const tr = document.createElement("tr");

          const tdIndex = el("td", "col-index", String(i + 1));

          const tdName = el("td", "col-name");
          const person = el("div", "person");
          const avatar = el("span", `avatar t${tone(row.name)}`, initials(row.name));
          avatar.setAttribute("aria-hidden", "true");
          person.append(avatar, el("span", "person-name", row.name ?? ""));
          tdName.appendChild(person);

          const tdTime = el("td", "col-time", row.time ?? "");

          const tdNote = el("td", "col-note");
          if (m.key === "other") tdNote.appendChild(el("span", "note-text", m.label));
          else tdNote.appendChild(el("span", `badge badge-${m.key}`, m.label));

          const tdMoney = el("td", "col-money");
          tdMoney.appendChild(el("span", "money", money === null ? "—" : formatAmount(money)));
          if (money !== null) tdMoney.appendChild(bar(money / max, "bar-thin"));

          tr.append(tdIndex, tdName, tdTime, tdNote, tdMoney);

          return {
            tr, index: i,
            name: String(row.name ?? ""),
            date: dateKey(row.time),
            money: money ?? 0,
            method: m.key,
            search: normalize(`${row.name} ${row.notice}`)
          };
        });

        const total = rows.reduce((s, r) => s + r.money, 0);
        const latest = rows.reduce((best, r) => (r.date > best.date ? r : best), { date: 0 });
        countUp($("total"), total, formatAmount);
        countUp($("count"), rows.length, n => nf.format(n), 600);
        $("latest").textContent = latest.date ? data[latest.index].time : "—";

        buildChips();
        main.removeAttribute("aria-busy");
        search.disabled = false;
        sortSelect.disabled = false;
        render();
      })
      .catch(err => {
        console.error("Lỗi tải dữ liệu:", err);
        main.removeAttribute("aria-busy");
        ["total", "count", "latest"].forEach(id => ($(id).textContent = "—"));
        const td = el("td", "state-error", "Không tải được dữ liệu. Vui lòng tải lại trang.");
        td.colSpan = 5;
        const tr = document.createElement("tr");
        tr.appendChild(td);
        tbody.replaceChildren(tr);
      });
  }

  /* ---------- finance page ---------- */

  // Series colours live in CSS (--s1…--s5, validated for light & dark), so a
  // theme switch repaints the charts without re-rendering. Colour follows the
  // category's position in the JSON — not its rank — so it stays stable.
  const SERIES = 5;

  function renderIncome(income, totalVND) {
    const fragment = document.createDocumentFragment();
    [...income]
      .sort((a, b) => (a.currency === "USD") - (b.currency === "USD") || b.value - a.value)
      .forEach(row => {
        const li = el("li");
        const wrap = el(row.href ? "a" : "div", "bar-row");
        if (row.href) wrap.href = row.href;

        const head = el("div", "bar-head");
        const label = el("span", "bar-label", row.label);
        if (row.count) label.appendChild(el("small", null, ` · ${row.count} lượt`));
        head.append(label, el("span", "bar-value", formatAmount(row.value, row.currency)));
        wrap.appendChild(head);

        if (row.currency !== "USD" && totalVND > 0) {
          const ratio = row.value / totalVND;
          const foot = el("div", "bar-foot");
          foot.append(bar(ratio, "bar-income"), el("span", "bar-pct", pct(ratio)));
          wrap.appendChild(foot);
        } else {
          wrap.appendChild(el("span", "muted small", "Không quy đổi sang VNĐ"));
        }
        li.appendChild(wrap);
        fragment.appendChild(li);
      });
    $("income-breakdown").replaceChildren(fragment);
  }

  function renderDonut(categories, totalVND) {
    const withSlot = categories.map((cat, i) => ({ ...cat, slot: (i % SERIES) + 1 }));
    const sorted = [...withSlot].sort((a, b) => b.vnd - a.vnd);
    const size = 200, stroke = 28, r = (size - stroke) / 2, c = 2 * Math.PI * r;

    const svg = svgEl("svg", { viewBox: `0 0 ${size} ${size}` });
    svg.appendChild(svgEl("circle", { class: "track", cx: size / 2, cy: size / 2, r, fill: "none", "stroke-width": stroke }));

    const tip = el("div", "chart-tip donut-tip");
    tip.hidden = true;

    let offset = 0;
    const gap = sorted.length > 1 ? 2 : 0; // 2px surface gap between segments
    const legend = document.createDocumentFragment();
    const segs = [];

    sorted.forEach(cat => {
      const ratio = totalVND > 0 ? cat.vnd / totalVND : 0;
      const len = Math.max(0, ratio * c - gap);
      const seg = svgEl("circle", {
        class: `seg s${cat.slot}`,
        cx: size / 2, cy: size / 2, r, fill: "none", "stroke-width": stroke,
        "stroke-dasharray": `${len} ${c - len}`, "stroke-dashoffset": -offset,
        transform: `rotate(-90 ${size / 2} ${size / 2})`
      });
      svg.appendChild(seg);
      offset += ratio * c;

      const li = el("li");
      li.tabIndex = 0;
      li.append(el("span", `dot s${cat.slot}`), el("span", "legend-name", cat.name), el("span", "legend-pct", pct(ratio)));
      legend.appendChild(li);

      const on = () => {
        svg.classList.add("dimmed");
        seg.classList.add("hot");
        li.classList.add("hot");
        tip.replaceChildren(el("strong", null, cat.name), el("span", null, `${formatAmount(cat.vnd)} · ${pct(ratio)}`));
        tip.hidden = false;
      };
      const off = () => {
        svg.classList.remove("dimmed");
        seg.classList.remove("hot");
        li.classList.remove("hot");
        tip.hidden = true;
      };
      [seg, li].forEach(n => {
        n.addEventListener("pointerenter", on);
        n.addEventListener("pointerleave", off);
      });
      li.addEventListener("focus", on);
      li.addEventListener("blur", off);
      segs.push(seg);
    });

    const center = el("div", "donut-center");
    center.append(el("span", "muted small", "Tổng chi"), el("strong", null, formatShort(totalVND)));

    $("donut").replaceChildren(svg, center, tip);
    $("donut").setAttribute("aria-label",
      "Cơ cấu chi: " + sorted.map(cat => `${cat.name} ${pct(totalVND ? cat.vnd / totalVND : 0)}`).join(", "));
    $("legend").replaceChildren(legend);
    return withSlot;
  }

  function renderExpenses(categories, totalVND) {
    const fragment = document.createDocumentFragment();
    [...categories]
      .sort((a, b) => b.vnd - a.vnd)
      .forEach((cat, i) => {
        const box = el("details", `panel expense-card s${cat.slot}`);
        box.open = i < 2;

        const summary = el("summary");
        const titles = el("div", "exp-titles");
        titles.append(el("h3", null, cat.name), el("span", "muted small", `${cat.items.length} khoản · ${pct(totalVND ? cat.vnd / totalVND : 0)} tổng chi`));
        summary.append(titles, el("span", "exp-total", formatMixed(cat.vnd, cat.usd)));
        box.appendChild(summary);

        const list = el("ul", "exp-items");
        [...cat.items]
          .sort((a, b) => toNumber(b.amount) - toNumber(a.amount))
          .forEach(item => {
            const li = el("li");
            li.append(
              el("span", "exp-name", item.name),
              el("span", "exp-amount", formatAmount(toNumber(item.amount), item.currency))
            );
            list.appendChild(li);
          });
        box.appendChild(list);
        fragment.appendChild(box);
      });
    $("expense-container").replaceChildren(fragment);
  }

  function initFinancePage(main) {
    loadFinance()
      .then(f => {
        countUp($("total-income"), f.incomeVND, n => formatMixed(n, f.incomeUSD));
        countUp($("total-expense"), f.expenseVND, n => formatMixed(n, f.expenseUSD));
        countUp($("total-balance"), f.balanceVND, n => formatMixed(n, f.balanceUSD));
        if (f.balanceVND < 0) document.querySelector(".kpi-feature").classList.add("negative");

        const ratio = f.incomeVND > 0 ? f.expenseVND / f.incomeVND : 0;
        const fill = $("ratio-fill");
        requestAnimationFrame(() => { fill.style.width = `${Math.min(1, ratio) * 100}%`; });
        fill.classList.toggle("over", ratio > 1);
        if (f.incomeVND > 0) countUp($("ratio-pct"), Math.round(ratio * 1000), n => pct(n / 1000));
        else $("ratio-pct").textContent = "—";
        $("ratio-text").textContent = f.incomeVND > 0
          ? `Đã chi ${formatAmount(f.expenseVND)} trên tổng thu ${formatAmount(f.incomeVND)} (chỉ tính VNĐ, USD không quy đổi).`
          : "Chưa có khoản thu.";
        $("ratio-bar").setAttribute("aria-valuenow", String(Math.round(ratio * 100)));

        renderIncome(f.income, f.incomeVND);
        const slotted = renderDonut(f.categories, f.expenseVND);
        renderExpenses(slotted, f.expenseVND);
        main.removeAttribute("aria-busy");
      })
      .catch(err => {
        console.error("Lỗi tải dữ liệu:", err);
        main.removeAttribute("aria-busy");
        ["total-income", "total-expense", "total-balance"].forEach(id => ($(id).textContent = "Lỗi tải dữ liệu"));
        $("ratio-text").textContent = "Không tải được dữ liệu. Vui lòng tải lại trang.";
        ["income-breakdown", "legend", "donut", "expense-container"].forEach(id => $(id).replaceChildren());
      });
  }

  /* ---------- topbar shadow on scroll ---------- */

  const topbar = document.querySelector(".topbar");
  if (topbar) {
    const onScroll = () => topbar.classList.toggle("scrolled", window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  /* ---------- boot ---------- */

  initTheme();
  initReveal();

  const main = document.querySelector("main[data-page]");
  const page = main?.dataset.page;
  if (page === "home") initHome();
  else if (page === "list") initListPage(main);
  else if (page === "finance") initFinancePage(main);
})();
