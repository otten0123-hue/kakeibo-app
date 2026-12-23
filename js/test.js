// 計算モジュールのテストと、移行データの照合（Excelの計算結果と一致するか）
import * as C from './calc.js?v=54';
import * as PS from './payslip.js?v=54';
import * as XL from './xlsx.js?v=54';

const out = document.getElementById('out');
let pass = 0;
let fail = 0;

function line(html, cls) {
  const p = document.createElement('div');
  if (cls) p.className = cls;
  p.innerHTML = html;
  out.appendChild(p);
}
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) pass++; else fail++;
  line(`${ok ? '✓' : '✕'} ${name}${ok ? '' : ` — 期待 ${JSON.stringify(expected)} / 実際 ${JSON.stringify(actual)}`}`, ok ? 'ok' : 'ng');
  return ok;
}
function throws(name, fn) {
  let ok = false;
  try { fn(); } catch { ok = true; }
  if (ok) pass++; else fail++;
  line(`${ok ? '✓' : '✕'} ${name}`, ok ? 'ok' : 'ng');
}
function summary() {
  document.getElementById('summary').innerHTML =
    `<span class="${fail ? 'ng' : 'ok'}">合格 ${pass} / 不合格 ${fail}</span>`;
}

// ---------- 単体テスト ----------
function unitTests() {
  {
    const t = "2026-12-20";
    eq("支払日: 当月16日", C.payDue(C.FIXED_ITEMS[0], "2026-12"), "2026-12-16");
    eq("支払日: 翌月10日", C.payDue(C.FIXED_ITEMS.find((r) => r.key === "gasElec"), "2026-12"), "2027-01-10");
    eq("必ず払うものは支払日の順", C.FIXED_ITEMS.map((r) => C.payDue(r, "2026-12")), ["2026-12-16", "2026-12-26", "2027-01-02", "2027-01-10", "2027-01-12", "2027-01-12"]);
    eq("支払日を過ぎて記録なし＝要確認", C.fixedStatus({ result: 0, plan: 160000, due: "2026-12-16", today: t }), { status: "alert", amount: 160000 });
    eq("支払日の前で記録なし＝見立て", C.fixedStatus({ result: 0, plan: 20146, due: "2027-01-10", today: t }), { status: "plan", amount: 20146 });
    eq("記録あり・支払日の前＝確定", C.fixedStatus({ result: 43387, plan: 43387, due: "2027-01-04", today: t }), { status: "fixed", amount: 43387 });
    eq("記録あり・支払日を過ぎた＝支払い済み", C.fixedStatus({ result: 160000, plan: 160000, due: "2026-12-16", today: t }), { status: "done", amount: 160000 });
    eq("隔月で払わない月＝今月なし", C.fixedStatus({ result: 0, plan: null, off: true, hand: true, today: t }), { status: "none", amount: 0 });
    eq("手入力の項目で未入力", C.fixedStatus({ result: 0, plan: 0, hand: true, due: "2027-01-12", today: t }), { status: "empty", amount: null });
    eq("手入力の項目で額を入れた＝確定", C.fixedStatus({ result: 0, plan: 30000, hand: true, userSet: true, due: "2027-01-12", today: t }), { status: "fixed", amount: 30000 });
    eq("手入力の項目で0を入れた＝今月なし", C.fixedStatus({ result: 0, plan: 0, hand: true, userSet: true, due: "2027-01-12", today: t }), { status: "none", amount: 0 });
    const so = C.savingsOut({ settings: { savings: {} }, plans: { months: [{ month: "2026-12", aeon: { deposit: 110000, items: [{ amount: 200000, memo: "賞与" }, { amount: -124000, memo: "ふるさと納税" }] }, ufj: { deposit: 35000 } }] } }, "2026-12", (acc) => ({ aeon: 110000, ufj: 35000 })[acc]);
    eq("貯金へ回す額（月々＋賞与。取り崩しは入れない）", so.reduce((a, x) => a + x.amount, 0), 345000);
    const fb = (acc) => ({ aeon: 110000, ufj: 35000 })[acc];
    eq("賞与の月（6月）はイオンに20万を上乗せ", C.depositAmount({ savings: {} }, "aeon", "2027-06", fb), 310000);
    eq("ふだんの月はイオン11万", C.depositAmount({ savings: {} }, "aeon", "2027-01", fb), 110000);
    eq("UFJは賞与の月も3.5万", C.depositAmount({ savings: {} }, "ufj", "2026-12", fb), 35000);
    eq("この月だけの額を入れた月はその額", C.depositAmount({ savings: { months: { "2026-12": { aeon: 150000 } } } }, "aeon", "2026-12", fb), 150000);
    eq("タバコの初期値＝520円×31日（12/15〜1/14）", C.frameDefault("tobacco", {}, "2026-12"), 16120);
    eq("生活費（人＋猫）の初期値", C.frameDefault("living", {}, "2026-12"), 55000);
    eq("平日のお小遣いの初期値", C.frameDefault("pocket", {}, "2026-12"), 24000);
    eq("今月だけ外した項目", [C.isHidden({ living: { hidden: { food: [{ from: "2026-12", to: "2026-12" }] } } }, "food", "2026-12"), C.isHidden({ living: { hidden: { food: [{ from: "2026-12", to: "2026-12" }] } } }, "food", "2027-01")], [true, false]);
    const lp = C.livingPlan({ settings: { ledgerStartMonth: "2026-12", tobacco: { prices: [{ from: "2026-12", price: 520 }], packsPerDay: 1 } }, plans: { months: [] }, history: [] }, "2026-12");
    eq("スクショ: 請求金額の行", C.parseUtilityBill("東邦ガス\nご請求金額\n１２，３４５円\nご使用量 345kWh\n電気料金"), { amount: 12345, how: "label", kind: "elec" });
    eq("スクショ: 見出しと数字がずれても下3行まで", C.parseUtilityBill("都市ガス\nご請求額\nお支払期限\n2027年1月10日\n6,120円"), { amount: 6120, how: "label", kind: "gas" });
    eq("スクショ: 見出しがなければいちばん大きい額", C.parseUtilityBill("1,200円\n8,410円\n300円"), { amount: 8410, how: "max", kind: null });
    eq("スクショ: 額がない", C.parseUtilityBill("東邦ガス\nログイン").amount, null);
    eq("外した項目を戻す（12月だけ外した→12月から戻す）", C.unhide([{ from: "2026-12", to: "2026-12" }], "2026-12"), []);
    eq("外した項目を戻す（10月からずっと外した→12月から戻す）", C.unhide([{ from: "2026-10", to: null }], "2026-12"), [{ from: "2026-10", to: "2026-11" }]);
    eq("Excelの暫定予算 16000+24000+2000+25000: 4つ目が猫", C.splitBudget({ total: 67000, parts: [16000, 24000, 2000, 25000] }, "2026-11", {}), { "タバコ": 16000, "小遣い": 24000, "猫": 25000, "食費": 2000 });
    eq("生活費枠の初期値が見立てになる", ["living", "tobacco", "pocket"].map((k) => lp.find((x) => x.key === k).amount), [55000, 16120, 24000]);
  }
  {
    const d = C.slipDeductions([
      { deduct: [{ name: "健康保険", amount: 20000 }, { name: "介護保険", amount: 3000 }, { name: "厚生年金", amount: 40000 }, { name: "雇用保険", amount: 3000 }, { name: "所得税", amount: 10000 }, { name: "住民税", amount: 20000 }, { name: "源泉調整", amount: -500 }, { name: "組合費", amount: 1000 }, { name: "子ども支援", amount: 500 }] },
      { pay: [{ name: "商品券", amount: 4000 }], deduct: [{ name: "所得税", amount: 5000 }, { name: "商品券相殺", amount: 4000 }] },
    ]);
    eq("控除を社会保険・税金・そのほかに分ける", d, { social: 66500, tax: 34500, other: 1000, inKind: { 商品券: 4000 }, slips: 2 });
  }
  line('<h2>会計月（15日起点）</h2>');
  eq('12/15 → 2026-12', C.accountingMonth('2026-12-15'), '2026-12');
  eq('12/14 → 2026-11', C.accountingMonth('2026-12-14'), '2026-11');
  eq('1/14 → 前年12月', C.accountingMonth('2027-01-14'), '2026-12');
  eq('1/1 → 前年12月', C.accountingMonth('2027-01-01'), '2026-12');
  eq('例: 12月分のクレカ(TF) 翌2日払い（1/2）→ 12月', C.accountingMonth('2027-01-02'), '2026-12');
  eq('例: 住宅ローン 16日 → 当月', C.accountingMonth('2026-12-16'), '2026-12');
  eq('例: ガス・電気 翌10日 → 前月', C.accountingMonth('2027-01-10'), '2026-12');
  eq('例: クレカ(UF/OKB) 翌12日 → 前月', C.accountingMonth('2027-01-12'), '2026-12');
  eq('例: 生活費・水道 26日 → 当月', C.accountingMonth('2026-12-26'), '2026-12');
  eq('例: 11月分の給料 12/15支給 → 12月', C.accountingMonth('2026-12-15'), '2026-12');
  eq('月末 3/31 → 3月', C.accountingMonth('2027-03-31'), '2027-03');
  eq('うるう年 2/29 → 2月', C.accountingMonth('2028-02-29'), '2028-02');
  eq('日時つきでも日付で判定', C.accountingMonth('2026-12-14T23:59:00+09:00'), '2026-11');
  throws('不正な日付はエラー', () => C.accountingMonth('2026/12'));
  eq('会計月の日数 12月=31', C.daysInAccountingMonth('2026-12'), 31);
  eq('会計月の日数 2028-02=29', C.daysInAccountingMonth('2028-02'), 29);
  eq('addMonths 2026-12 +1', C.addMonths('2026-12', 1), '2027-01');
  eq('addMonths 2027-01 -1', C.addMonths('2027-01', -1), '2026-12');

  line('<h2>暫定予算の内訳</h2>');
  const s0 = { tobacco: { packsPerDay: 1, prices: [] } };
  eq('値段未設定: 元データの内訳どおり', C.splitBudget({ total: 60000, parts: [10000, 20000, 25000, 5000] }, '2026-12', s0),
    { 'タバコ': 10000, '小遣い': 20000, '猫': 5000, '食費': 25000 });
  const s1 = { tobacco: { packsPerDay: 1, prices: [{ from: '2020-01', price: 500 }, { from: '2026-10', price: 600 }] } };
  eq('値段設定あり（2026-12: 600円×31日）', C.splitBudget({ total: 60000, parts: [10000, 20000, 25000, 5000] }, '2026-12', s1),
    { 'タバコ': 18600, '小遣い': 11400, '猫': 5000, '食費': 25000 });
  eq('2つ分けの月（2021-02: 500円×28日）', C.splitBudget({ total: 30000, parts: [10000, 20000] }, '2021-02', s1),
    { 'タバコ': 14000, '小遣い': 16000 });
  const split = C.splitBudget({ total: 30000, parts: [10000, 20000] }, '2021-03', s1);
  eq('内訳を変えても合計は変わらない', split['タバコ'] + split['小遣い'], 30000);

  line('<h2>取引の作成</h2>');
  const settings = { monthStartDay: 15, categories: [{ name: '食費', group: 'living' }, { name: '給与', group: 'income' }, { name: '旅行', group: 'special' }] };
  const [ex] = C.makeEntries({ type: 'expense', date: '2027-01-02', amount: '580', account: 'cash', category: '食費', memo: ' コンビニ ' }, settings);
  eq('支出はマイナス', ex.amount, -580);
  eq('会計月を自動判定', ex.month, '2026-12');
  eq('メモの前後の空白を除く', ex.memo, 'コンビニ');
  eq('id は UUID 形式', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ex.id), true);
  const [ov] = C.makeEntries({ type: 'expense', date: '2027-01-02', amount: 100, account: 'cash', category: '食費', month: '2027-01', monthOverridden: true }, settings);
  eq('会計月の手動上書き', [ov.month, ov.monthOverridden], ['2027-01', true]);
  const tr = C.makeEntries({ type: 'transfer', date: '2026-12-26', amount: 110000, account: 'salary', toAccount: 'aeon' }, settings);
  eq('振替は2件1組', [tr.length, tr[0].amount, tr[1].amount, tr[0].transferId === tr[1].transferId], [2, -110000, 110000, true]);
  throws('金額0はエラー', () => C.makeEntries({ type: 'expense', date: '2026-12-20', amount: 0, account: 'cash', category: '食費' }, settings));
  throws('振替先が同じ口座はエラー', () => C.makeEntries({ type: 'transfer', date: '2026-12-20', amount: 1, account: 'aeon', toAccount: 'aeon' }, settings));

  line('<h2>取引からの月次集計</h2>');
  const [inc] = C.makeEntries({ type: 'income', date: '2026-12-15', amount: 400000, account: 'salary', category: '給与', gross: 520000 }, settings);
  const [trip] = C.makeEntries({ type: 'expense', date: '2026-12-20', amount: 50000, account: 'aeon', category: '旅行', memo: '旅行' }, settings);
  const ledger = [ex, inc, trip, ...tr];
  const sm = C.summarizeLedger(ledger, '2026-12', settings);
  eq('生活費は living の支出だけ', sm.living, 580);
  eq('手取・額面', [sm.net, sm.gross], [400000, 520000]);
  eq('貯金（給与→イオンの振替）', sm.saving.aeon, 110000);
  eq('イオンの増減 = 貯金 − 旅行', sm.flow.aeon, 60000);
  eq('振替は支出に数えない', sm.byCat['振替'], undefined);
  const bs = C.budgetStatus({ budget: { total: 60000, items: [{ category: 'タバコ' }, { category: '小遣い' }, { category: '猫' }, { category: '食費' }] } }, ledger, '2026-12');
  eq('今月あと使えるお金', [bs.spent, bs.remaining], [580, 59420]);
  eq('予定の取引は数えない', C.budgetStatus({ budget: { total: 1000, items: [{ category: '食費' }] } }, [{ ...ex, status: 'planned' }], '2026-12').spent, 0);

  line('<h2>生活費の予測</h2>');
  const hist = (month, water) => ({ month, kind: 'legacy', hasLiving: true, byCat: { '水道': water } });
  const H = [hist('2023-01', 1000), hist('2024-01', 6000), hist('2025-01', 7000), hist('2026-01', 8000)];
  const fs = { budget: { total: 60000 } };
  const f1 = C.forecastMonth(H, '2027-01');
  eq('同じ月の直近3年の平均（古い年は使わない）', [f1.water.amount, f1.water.basis], [7000, '過去3年の1月の平均']);
  eq('やりくりの項目（食費など）は予測しない', f1.food.amount, null);
  const f2 = C.forecastMonth(H, '2027-05');
  eq('同じ月がなければ直近の平均', [f2.water.amount, f2.water.basis], [5500, '直近4か月の平均']);
  eq('対象月より後の実績は使わない', C.forecastMonth(H, '2025-01').water.amount, 3500);
  const ol = C.livingOutlook({ months: H, plans: { months: [{ month: '2027-01', water: 5000, budget: { total: 60000, parts: [10000, 20000, 25000, 5000] } }, { month: '2028-01', water: 3000 }] }, settings: fs }, '2027-01', 13);
  const w = (r) => r.items.find((x) => x.key === 'water');
  eq('予定5,000 / 予測7,000 → 差2,000は「多め」にしない', w(ol[0]).over, false);
  eq('予定3,000 / 予測7,000 → 「多め」', w(ol[12]).over, true);
  eq('予定がない項目は予測を見立てにして、印なし', [w(ol[1]).source, w(ol[1]).over], ['forecast', false]);
  eq('暫定予算はタバコ・小遣い・猫・食費に分ける', ['tobacco', 'pocket', 'cat', 'food'].map((k) => ol[0].items.find((x) => x.key === k).amount), [10000, 20000, 5000, 25000]);
  eq('予定に暫定予算がない月は、近い月の内訳', ol[1].items.find((x) => x.key === 'food').amount, 25000);
  eq('表の順: 必ず払うもの → その他 → やりくり', C.LIVING_ITEMS.map((i) => i.name).join(','), '住宅ローン,水道,ガス・電気,クレカ（TF）,クレカ（UF）,クレカ（OKB）,髪・整体,猫様の生活費,食費,タバコ,小遣い');

  line('<h2>生活費の見立て（この月だけ・毎月）</h2>');
  const lvS = {
    living: {
      months: { '2027-02': { mortgage: 70000 } },
      routines: { mortgage: [{ from: '2027-03', amount: 65000 }, { from: '2027-06', amount: null }], extra1: [{ from: '2027-01', amount: 3000 }] },
      items: { hairBody: { name: '散髪', cats: ['散髪'] } },
      custom: [{ key: 'extra1', name: 'ジム', from: '2027-01', to: null }, { key: 'extra2', name: '車検', from: '2027-02', to: '2027-02' }],
    },
  };
  const P2 = { months: ['2027-01', '2027-02', '2027-03', '2027-06'].map((m) => ({ month: m, mortgage: 60000 })) };
  const lp = (m) => C.livingPlan({ settings: lvS, plans: P2, history: [] }, m);
  const mort = (m) => { const x = lp(m).find((i) => i.key === 'mortgage'); return [x.amount, x.source]; };
  eq('Excelの予定', mort('2027-01'), [60000, 'excel']);
  eq('この月だけの見立てが優先', mort('2027-02'), [70000, 'month']);
  eq('毎月の見立て（3月から）', mort('2027-03'), [65000, 'routine']);
  eq('毎月の見立てを外すと Excel に戻る', mort('2027-06'), [60000, 'excel']);
  eq('名前を変えた項目', lp('2027-01').find((i) => i.key === 'hairBody').name, '散髪');
  eq('名前を変えても前のカテゴリも数える', C.livingItems({ byCat: { '髪・整体': 1000, '散髪': 2000 } }, C.livingItemDefs(lvS, '2027-01')).hairBody, 3000);
  eq('追加した項目（毎月）', lp('2027-05').filter((i) => i.custom).map((i) => `${i.name}:${i.amount}`).join(','), 'ジム:3000');
  eq('追加した項目（この月だけ）は その月にだけ出る', [lp('2027-02').some((i) => i.key === 'extra2'), lp('2027-03').some((i) => i.key === 'extra2')], [true, false]);

  line('<h2>給料</h2>');
  const pay = (month, gross, net, kind = 'legacy') => ({ month, kind, gross, net });
  const P = [pay('2026-01', 100000, 80000), pay('2026-02', 100000, 80000), pay('2026-03', 100000, 80000), pay('2026-04', 100000, 74000), pay('2026-05', 100000, 80000, 'planned')];
  const tr2 = C.takeHomeRates(P);
  eq('3か月そろうまでは平均なし', tr2[2].avg, null);
  eq('手取率74%は平均80%から−6ポイントで注意', [Math.round(tr2[3].diff * 1000) / 10, tr2[3].alert], [-6, true]);
  const iy = C.incomeByYear([pay('2025-06', 300000, 240000), ...P]);
  eq('年合計（予定を含む）と実績だけ', [iy[1].gross, iy[1].grossActual, iy[1].plannedMonths], [500000, 400000, 1]);
  eq('前年比', iy[1].grossDiff, 200000);

  line('<h2>貯蓄</h2>');
  const T = [{ month: '2025-12', kind: 'legacy', total: 1000000 }, { month: '2026-12', kind: 'planned', total: 2300000 }];
  const sp = C.savingsProgress({ months: T, settings: { savings: { annualTarget: 1200000 } } }, '2026-06', 1500000);
  eq('今年の増加・6月分までの目標・差（6月は賞与の上乗せ20万を含む）', [sp.increase, sp.expected, sp.ahead], [500000, 800000, -300000]);
  eq('予定どおりの年末', [sp.yearEndPlanTotal, sp.yearEndPlanIncrease], [2300000, 1300000]);
  eq('利回り0%: 月1,000円×12か月', C.projectTotal(0, 1000, 0, 12), 12000);
  eq('利回り年12%: 1か月で1%', C.projectTotal(100000, 0, 12, 1), 101000);
  const pt = C.projectionTable({ start: 0, paces: [{ monthly: 1000 }], returnPct: 0, birthMonth: '1990-06', month: '2026-12' });
  eq('生年月あり: 1年後は37歳（36歳6か月から12か月）', [pt[0].label, pt[0].age, pt[0].months, pt[0].values[0]], ['1年後', 37, 12, 12000]);
  eq('年齢は月単位（1月生まれ・12月時点は誕生日前）', C.ageAt('1990-01', '2026-12'), 36);
  eq('生年月なし: 何年後', C.projectionTable({ start: 0, paces: [{ monthly: 1 }], returnPct: 0, birthMonth: null, month: '2026-12' })[0].label, '1年後');
  const series = Array.from({ length: 15 }, (_, i) => ({ month: C.addMonths('2025-01', i), kind: 'legacy', total: 10000 * i }));
  eq('実績ペース（直近12か月の平均増加）', C.actualPace(series), 10000);

  line('<h2>給料と賞与を分ける</h2>');
  eq('内訳 300,000+500,000、ふだん310,000 → 給料300,000・賞与500,000', C.splitPay(800000, 640000, [300000, 500000], [240000, 400000], 310000),
    { salary: 300000, bonus: 500000, salaryNet: 240000, bonusNet: 400000, mixed: false, estimated: true });
  eq('順番が逆でも分けられる', C.splitPay(800000, null, [500000, 300000], null, 310000).salary, 300000);
  eq('ふだんに近い内訳が2つ（どれもきりのよい額）→ 合算', C.splitPay(900000, null, [300000, 320000, 280000], null, 300000).mixed, true);
  eq('近い内訳が2つでも、きりのよい額が1つならそれが賞与', [C.splitPay(1020123, null, [500123, 520000], null, 510000).salary, C.splitPay(1020123, null, [500123, 520000], null, 510000).bonus], [500123, 520000]);
  eq('内訳なしで ふだんの1.5倍超 → 合算', C.splitPay(900000, null, null, null, 300000).mixed, true);
  eq('内訳なしで ふだんどおり → 全部給料', [C.splitPay(310000, 250000, null, null, 300000).salary, C.splitPay(310000, 250000, null, null, 300000).bonus], [310000, 0]);
  const PM = [
    ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05'].map((m) => ({ month: m, kind: 'legacy', gross: 300000, net: 240000 })),
    { month: '2026-06', kind: 'legacy', gross: 800000, net: 600000, grossParts: [500000, 300000] },
    { month: '2026-07', kind: 'legacy', gross: 300000, net: 225000 },
  ];
  C.attachPay(PM);
  eq('前後の月から給料を見分ける', [PM[5].pay.salary, PM[5].pay.bonus], [300000, 500000]);
  const thr = C.takeHomeRates(PM);
  eq('賞与の月は手取率の比較から外す', [thr[5].bonus, thr[5].alert], [true, false]);
  eq('給料だけの月どうしで比べる（80%→75%は−5ポイント）', [Math.round(thr[6].diff * 1000) / 10, thr[6].alert], [-5, true]);
  const im = C.incomeMonths(PM, '2026');
  eq('1〜12月を必ず並べる（8〜12月は未記録）', [im.length, im[7].status, im[11].status, im[5].bonus], [12, 'none', 'none', 500000]);
  const prevY = ['2025-01', '2025-02', '2025-12'].map((m) => ({ month: m, kind: 'legacy', gross: 100000, net: 80000 }));
  const ytd = C.incomeYearToDate([...prevY, ...PM], '2026');
  eq('前年同期は同じ月まで（12月を除く）', [ytd.upto, ytd.gross, ytd.prevGross, ytd.missing.length], ['2026-07', 2600000, 200000, 5]);

  line('<h2>隔月の支払い</h2>');
  const wm = Array.from({ length: 24 }, (_, i) => {
    const month = C.addMonths('2024-01', i);
    return { month, kind: 'legacy', hasLiving: true, byCat: { '水道': Number(month.slice(5)) % 2 ? 7000 : 0, 'ガス・電気': 15000 } };
  });
  eq('水道は奇数月', C.billingCycle(wm, 'water', '2026-01'), 'odd');
  eq('ガス・電気は毎月（隔月ではない）', C.billingCycle(wm, 'gasElec', '2026-01'), null);
  eq('奇数月かどうか', [C.isCycleMonth('odd', '2026-11'), C.isCycleMonth('odd', '2026-12'), C.isCycleMonth(null, '2026-12')], [true, false, true]);

  line('<h2>月々の積立と年間目標</h2>');
  const ms = { savings: { monthly: [{ from: '2026-01', amount: 110000 }, { from: '2026-07', amount: 120000 }] } };
  eq('7月から12万に引き上げ（6月は賞与の上乗せで31万）', [C.monthlySaving(ms, '2026-06'), C.monthlySaving(ms, '2026-07')], [310000, 120000]);
  eq('年間目標 = 11万×6 + 12万×6 + 賞与の上乗せ20万×2', C.yearTarget(ms, '2026'), 1780000);
  eq('3月分までの目標', C.targetToDate(ms, '2026-03'), 330000);
  eq('未設定なら予定の額', C.monthlySaving({ savings: {} }, '2026-03', 110000), 110000);

  line('<h2>貯蓄の動きの種類</h2>');
  const sl = C.savingLines({
    saving: { aeon: 110000, ufj: 0 },
    items: [
      { account: 'ufj', amount: 896, memo: '利息' },
      { account: 'aeon', amount: 200000, memo: '賞与' },
      { account: 'aeon', amount: -1000000, memo: '楽天証券へ' },
      { account: 'rakuten', amount: 1000000, memo: '入金' },
      { account: 'aeon', amount: -33000, memo: '自動車保険' },
    ],
  });
  eq('積立・利息・臨時の入金・口座間の移動・取り崩し', sl.map((l) => l.kind).join(','), 'deposit,interest,in,internal,internal,out');
  const sy = C.savingsYear([{ month: '2026-03', kind: 'legacy', saving: { aeon: 110000 }, items: [{ account: 'ufj', amount: 500, memo: '利息' }, { account: 'aeon', amount: -10000, memo: '' }] },
    { month: '2026-04', kind: 'planned', saving: { aeon: 110000 }, items: [] }], '2026', '2026-12');
  eq('年の内訳（予定の月は数えない）', [sy.deposit, sy.interest, sy.out, sy.increase], [110000, 500, -10000, 100500]);
  const ns = C.normalizeSettings({ categories: [{ name: '給与', group: 'income' }] });
  eq('利息・返金・返済・立替のカテゴリを足す', ns.categories.map((c) => c.name).join(','), '給与,利息,返金・返済,立替精算,立替（仕事）');
  const ns2 = C.normalizeSettings({ savings: { monthly: [{ from: '2026-01', amount: 100000 }] } });
  eq('以前の「月々の積立」はイオン銀行の額へ', [ns2.savings.routines.aeon[0].amount, ns2.savings.monthly], [100000, undefined]);

  line('<h2>月々の貯金と未入金</h2>');
  const fb = (acc, m) => ({ aeon: 100000, ufj: 30000 }[acc]);
  const svS = { ledgerStartMonth: '2026-11', savings: { routines: { aeon: [{ from: '2026-01', amount: 100000 }] }, months: { '2026-12': { ufj: 0 } }, pendingLegacy: [{ month: '2026-10', account: 'aeon' }] } };
  eq('口座ごとの月々の額（UFJは予定から・12月だけ0）', [C.routineAmount(svS, 'aeon', '2026-12', fb), C.routineAmount(svS, 'ufj', '2026-11', fb), C.routineAmount(svS, 'ufj', '2026-12', fb)], [100000, 30000, 0]);
  eq('合計の月々の額', C.monthlySaving(svS, '2026-11', fb), 130000);
  const lg = { months: [{ month: '2026-10', aeon: { deposit: 100000 } }] };
  const dep = C.makeDeposit({ account: 'aeon', forMonth: '2026-11', amount: 100000, date: '2026-12-20', settings: svS });
  const pd = C.pendingDeposits({ settings: svS, ledger: [dep], legacy: lg }, '2026-12', fb);
  eq('未入金（11月分のイオンは入金済み。12月は賞与の上乗せ込み）', pd.map((p) => `${p.month}:${p.account}:${p.amount}`).join(','), '2026-10:aeon:100000,2026-11:ufj:30000,2026-12:aeon:300000');
  const sb = C.savingBalances({ settings: { ...svS, accounts: [{ id: 'aeon', inTotal: true }, { id: 'ufj', inTotal: true }] }, ledger: [dep], legacy: lg }, '2026-12', fb);
  eq('実際の残高と見込み（イオン）', [sb.actual.aeon, sb.pending.aeon, sb.book.aeon], [100000, 400000, 500000]);
  const mvS = { ledgerStartMonth: '2026-12', accounts: ['aeon', 'ufj', 'rakuten'].map((id) => ({ id, inTotal: true })) };
  const mvL = { months: [
    { month: '2026-02', rakuten: { deposit1: 300 }, aeon: { items: [{ amount: -300, memo: '楽天へ' }] } },
    { month: '2026-06', rakuten: { deposit1: 1000, deposit2: 1000 }, aeon: { items: [{ amount: -1000, memo: '' }] }, ufj: { items: [{ amount: -1000, memo: '' }, { amount: -50, memo: '買い物' }] } },
  ] };
  const mvE = C.makeEntries({ type: 'transfer', amount: 70, date: '2026-12-20', account: 'ufj', toAccount: 'rakuten' }, mvS);
  const mv = C.savingMoves({ legacy: mvL, ledger: mvE, settings: mvS });
  eq('口座間の移動（Excel分は同じ額の出金と組にする）', mv.map((m) => `${m.from}>${m.to}:${m.amount}`).join(','), 'aeon>rakuten:300,aeon>rakuten:1000,ufj>rakuten:1000,ufj>rakuten:70');
  eq('楽天証券の元本の出どころ', C.moveTotals(mv, 'rakuten').received, { aeon: 1300, ufj: 1070 });
  eq('UFJから送った先', C.moveTotals(mv, 'ufj').sent, { rakuten: 1070 });
  eq('入金済みの記録は貯金として数える', C.summarizeLedger([dep], '2026-12', svS).saving.aeon, 100000);

  line('<h2>給与明細（暗号の部品・取り込み）</h2>');
  const hx = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
  const te = new TextEncoder();
  eq('MD5 空文字', hx(PS.md5(te.encode(''))), 'd41d8cd98f00b204e9800998ecf8427e');
  eq('MD5 abc', hx(PS.md5(te.encode('abc'))), '900150983cd24fb0d6963f7d28e17f72');
  eq('MD5 64バイト超', hx(PS.md5(te.encode('a'.repeat(100)))), '36a92cc94a9e0fa21f625f8bfb007adf');
  eq('RC4 Key/Plaintext', hx(PS.rc4(te.encode('Key'), te.encode('Plaintext'))), 'bbf316e8d940af0ad3');
  const slipS = { ledgerStartMonth: '2026-12', monthStartDay: 15 };
  const sal = C.payslipRecord({ kind: 'salary', titleMonth: '2026-11', workMonth: '2026-11', payMonth: '2026-12', gross: 500000, net: 400000, deductTotal: 100000, pay: [], deduct: [], checks: {} });
  eq('明細の支給日（翌月15日）', [sal.payDate, sal.key], ['2026-12-15', 'salary-2026-11-500000-400000']);
  const pe1 = C.payslipEntries(sal, [], slipS);
  eq('入金を記録（給与口座・手取・額面）', [pe1.upsert.length, pe1.upsert[0].account, pe1.upsert[0].amount, pe1.upsert[0].gross, pe1.upsert[0].month, pe1.upsert[0].category], [1, 'salary', 400000, 500000, '2026-12', '給与']);
  eq('同じ明細は二重に入れない', C.payslipEntries(sal, pe1.upsert, slipS).upsert.length, 0);
  const man = C.makeEntries({ type: 'income', amount: 399000, date: '2026-12-15', account: 'salary', category: '給与' }, slipS);
  const pe2 = C.payslipEntries(sal, man, slipS);
  eq('手入力の給与は明細の値に直す（同じ記録）', [pe2.upsert[0].id === man[0].id, pe2.upsert[0].amount, pe2.upsert[0].payslipKey], [true, 400000, sal.key]);
  eq('Excelの期間は入金を記録しない', C.payslipEntries({ ...sal, payMonth: '2026-10' }, [], slipS).upsert.length, 0);
  const apM = [{ month: '2025-06', kind: 'legacy', gross: 1500, net: 1200 }, { month: '2025-07', kind: 'legacy', gross: 1000, net: 800 }, { month: '2025-08', kind: 'legacy', gross: 9000, net: 7000 }];
  const slp = (payMonth, kind, gross, net) => ({ payMonth, kind, gross, net });
  C.applyPayslips(apM, { slips: [slp('2025-06', 'salary', 500, 400), slp('2025-06', 'bonus', 1000, 800), slp('2025-07', 'salary', 1010, 810), slp('2025-08', 'salary', 4000, 3000)] }, '2026-12');
  eq('明細どおりに給料と賞与を分ける', [apM[0].pay.salary, apM[0].pay.bonus, apM[0].pay.bonusNet], [500, 1000, 800]);
  eq('明細がそろった月は額面・手取も明細の値（Excelの打ち間違いを直す）', [apM[1].gross, apM[1].net, apM[1].slipFix.gross], [1010, 810, 1000]);
  eq('賞与の明細がない月は、Excelとの差があっても賞与0（明細の値にする）', [apM[2].gross, apM[2].net, apM[2].pay.bonus, apM[2].pay.salary], [4000, 3000, 0, 4000]);
  const reS = C.payslipRecord({ kind: 'salary', titleMonth: '2026-11', workMonth: '2026-11', payMonth: '2026-12', gross: 510000, net: 410000, deductTotal: 100000, pay: [{ name: '基本給', amount: 500000 }, { name: '立替経費精算', amount: 10000 }], deduct: [], checks: {} });
  const reE = C.payslipEntries(reS, [], slipS).upsert;
  eq('立替経費精算は給料に入れず、別の入金にする', reE.map((e) => [e.category, e.amount, e.gross ?? null]), [['給与', 400000, 500000], ['立替精算', 10000, null]]);
  const reM = [{ month: '2025-09', kind: 'legacy', gross: 500000, net: 400000 }];
  C.applyPayslips(reM, { slips: [reS].map((x) => ({ ...x, payMonth: '2025-09' })) }, '2026-12');
  eq('立替経費精算を除くとExcelと一致（直さない）', [reM[0].gross, reM[0].net, reM[0].slipFix || null], [500000, 400000, null]);
  // 再発防止: Excelが立替経費精算を額面に含めた月（2026年4・5・10月）に、立替が賞与にならない
  const reX = [{ month: '2025-10', kind: 'legacy', gross: 510000, net: 410000 }];
  C.applyPayslips(reX, { slips: [{ ...reS, payMonth: '2025-10' }] }, '2026-12');
  eq('Excelが立替を額面に含めた月: 賞与0・額面と手取は立替を除く', [reX[0].pay.bonus, reX[0].pay.salary, reX[0].gross, reX[0].net], [0, 500000, 500000, 400000]);
  eq('Excelが立替を額面に含めた月: 理由として立替の額を残す', [reX[0].slipFix.gross, reX[0].slipFix.reimburse], [510000, 10000]);
  const bonusRows = [...apM, ...reM, ...reX].filter((m) => m.pay && m.pay.bonus > 0 && m.pay.bonusNet === m.pay.bonus);
  eq('手取率100%の賞与（額面＝手取）が出ない', bonusRows.length, 0);

  line('<h2>クレカの請求額（メール）</h2>');
  eq('旧形式のメール本文を読む', C.parseTfBill('次回のお支払い予定金額をご案内いたします。\nお支払い日：2025年12月2日\nお支払い予定金額：32442円\n【2025年12月】'), { payDate: '2025-12-02', amount: 32442 });
  eq('新形式のメール本文を読む（改行・カンマ区切り）', C.parseTfBill('次回のお支払い予定金額をご案内いたします。\n\nお支払い日\n2027年1月4日\n\nお支払い予定金額\n43,387円\n\nご利用カード'), { payDate: '2027-01-04', amount: 43387 });
  eq('金額のないメールは読まない', C.parseTfBill('【ENEOSカード】次回のお支払い日は12月2日です'), null);
  const bS = { ledgerStartMonth: '2026-12', monthStartDay: 15 };
  const bill = C.billRecord({ card: 'tf', payDate: '2027-01-04', amount: 43387, mailDate: '2026-12-13T11:37:00+09:00', msgId: 'a' }, bS);
  eq('1月4日払いは12月の会計月', [bill.key, bill.month], ['tf-2027-01-04', '2026-12']);
  eq('形の違うファイルは取り込まない', [C.billRecord({ card: 'x', payDate: '2027-01-04', amount: 1 }, bS), C.billRecord({ card: 'tf', payDate: '1/4', amount: 1 }, bS), C.billRecord({ card: 'tf', payDate: '2027-01-04', amount: -5 }, bS)], [null, null, null]);
  const newer = { ...bill, amount: 44000, mailDate: '2026-12-20T09:00:00+09:00' };
  eq('同じ支払日は新しいメールの値', C.mergeBills([newer], [bill]).map((b) => b.amount), [44000]);
  const be1 = C.billEntries(bill, [], bS);
  eq('クレカ（TF）の支出として記録（給与口座）', be1.upsert.map((e) => [e.type, e.category, e.account, e.amount, e.date, e.month, e.billKey]), [['expense', 'クレカ（TF）', 'salary', -43387, '2027-01-04', '2026-12', 'tf-2027-01-04']]);
  eq('同じ請求は二重に入れない', C.billEntries(bill, be1.upsert, bS).upsert.length, 0);
  const be2 = C.billEntries(newer, be1.upsert, bS);
  eq('金額が変わったら同じ記録を直す', [be2.upsert[0].id === be1.upsert[0].id, be2.upsert[0].amount], [true, -44000]);
  const manTF = C.makeEntries({ type: 'expense', amount: 40000, date: '2027-01-04', account: 'salary', category: 'クレカ（TF）' }, bS);
  const be3 = C.billEntries(bill, manTF, bS);
  eq('手入力のTFはメールの値に直す（同じ記録）', [be3.upsert.length, be3.upsert[0].id === manTF[0].id, be3.upsert[0].amount], [1, true, -43387]);
  eq('Excelの期間は記録しない', C.billEntries(C.billRecord({ card: 'tf', payDate: '2026-12-02', amount: 30000 }, bS), [], bS).upsert.length, 0);
  eq('請求0円は記録しない', C.billEntries({ ...bill, amount: 0 }, [], bS).upsert.length, 0);
  const rb = { ...bill, amount: 243197, reimburse: 190800 };
  const be4 = C.billEntries(rb, [], bS);
  eq('立替の分は「立替（仕事）」に分けて記録（生活費はその残り）', be4.upsert.map((e) => [e.category, e.amount, e.account, e.billKey]), [['クレカ（TF）', -52397, 'salary', 'tf-2027-01-04'], ['立替（仕事）', -190800, 'salary', 'tf-2027-01-04']]);
  const be5 = C.billEntries(rb, be1.upsert, bS);
  eq('あとから立替を入れると、TFの記録を直して立替を足す', [be5.upsert.length, be5.upsert[0].id === be1.upsert[0].id, be5.upsert[0].amount, be5.upsert[1].category], [2, true, -52397, '立替（仕事）']);
  const be6 = C.billEntries({ ...rb, reimburse: 0 }, be4.upsert, bS);
  eq('立替を0にすると立替の記録を外し、TFを請求額に戻す', [be6.remove.map((e) => e.category), be6.upsert.map((e) => e.amount)], [['立替（仕事）'], [-243197]]);
  eq('立替は請求額を超えない', C.billSplit({ amount: 1000, reimburse: 5000 }), { living: 0, reimburse: 1000 });
  eq('新しいメールでも入れておいた立替は引き継ぐ', C.mergeBills([{ ...bill, reimburse: 1000 }], [newer]).map((b) => [b.amount, b.reimburse]), [[44000, 1000]]);
  const catS = C.normalizeSettings({ ...bS, categories: [{ name: 'クレカ（TF）', group: 'living' }], accounts: [] });
  const sumR = C.summarizeLedger(be4.upsert, '2026-12', catS);
  eq('立替（仕事）は生活費に数えない（口座からは請求額どおり出る）', [sumR.living, sumR.flow.salary], [52397, -243197]);

  {
  // 画面案 第3版: 必ず払うものの状態は日付で決める・金額の色は確定かどうか
  const T3 = '2026-12-20';
  eq('支払日が今日より前は支払済', C.fixedView({ st: { status: 'alert', amount: 160000 }, due: '2026-12-16', today: T3, source: 'excel' }).label, '支払済');
  eq('Excelの予定の額は黒（確定）', C.fixedView({ st: { status: 'alert', amount: 160000 }, due: '2026-12-16', today: T3, source: 'excel' }).blue, false);
  eq('支払日が今日からは支払予定', C.fixedView({ st: { status: 'fixed', amount: 43387 }, due: '2027-01-04', today: T3, source: 'forecast' }).label, '支払予定');
  eq('支払日が今日なら支払予定', C.fixedView({ st: { status: 'plan', amount: 1 }, due: T3, today: T3, source: 'forecast' }).label, '支払予定');
  eq('見立て（過去の平均）の額は青（未定）', C.fixedView({ st: { status: 'plan', amount: 20146 }, due: '2027-01-10', today: T3, source: 'forecast' }).blue, true);
  eq('今月なしは0', C.fixedView({ st: { status: 'none', amount: 0 }, due: '2027-01-12', today: T3, source: 'month' }).label, '今月なし');
  eq('未精算＝支払予定の合計（TF＋ガス）', C.unsettledTotal([
    { label: '支払済', amount: 160000 }, { label: '今月なし', amount: 0 }, { label: '支払予定', amount: 43387 }, { label: '支払予定', amount: 20146 }]), 63533);

  // 銀行の詳細: Excelの頃の月は列のとおり
  const rec = { month: '2026-11', ufj: { deposit: 35000, items: [{ memo: 'こたはちの去勢', amount: -47600 }] }, aeon: { deposit: 110000 }, rakuten: { profit: 5 } };
  eq('UFJの入金・出金（Excel）', JSON.stringify(C.legacyAccountLines(rec, 'ufj')), JSON.stringify([{ name: '積立（給料から）', amount: 35000 }, { name: 'こたはちの去勢', amount: -47600 }]));
  eq('イオンの定期貯金（Excel）', C.legacyAccountLines(rec, 'aeon')[0].name, '定期貯金（給料から）');
  eq('楽天の利益確定（Excel）', C.legacyAccountLines(rec, 'rakuten')[0].amount, 5);

  // 貯金・積立の目標（今のペース）
  const st = { ledgerStartMonth: '2026-12', savings: { routines: { aeon: [{ from: '2000-01', amount: 110000 }], ufj: [{ from: '2000-01', amount: 35000 }] } } };
  const lg = { months: [{ month: '2026-11', aeon: { deposit: 110000 }, ufj: { deposit: 35000 } }] };
  eq('1年で貯める（2027年: 145,000×12＋賞与20万×2）', C.yearSaving({ settings: st, legacy: lg }, 2027), 145000 * 12 + 400000);
  const tg = C.savingTargets({ settings: st, legacy: lg }, '2026-12', 1000000, 2);
  eq('年末の資産（今年は今の額のまま）', tg[0].end, 1000000);
  eq('年末の資産（来年は1年分を足す）', tg[1].end, 1000000 + 145000 * 12 + 400000);

  // 締め作業の保留
  eq('保留の持ち越しだけ出す', JSON.stringify(C.heldCarries({ living: { closes: { '2026-12': { carry: 184044, choice: 'hold' }, '2026-11': { carry: 1, choice: 'ufj' } } } })), JSON.stringify([{ month: '2026-12', carry: 184044 }]));
  }
  // 先の予定の月の貯金は、月々の額＋賞与の月の上乗せ
  {
    const pm = C.buildMonthly({ legacy: { months: [] }, plans: { months: [{ month: "2027-05", aeon: { deposit: 110000 } }, { month: "2027-06", aeon: { deposit: 110000 } }] }, ledger: [], settings: { ledgerStartMonth: "2026-12" } });
    eq("予定の月: 6月はイオン 11万＋20万", pm.find((x) => x.month === "2027-06").saving.aeon, 310000);
    eq("予定の月: 5月はイオン 11万", pm.find((x) => x.month === "2027-05").saving.aeon, 110000);
    eq("予定の月: 残高にも上乗せが入る", pm.find((x) => x.month === "2027-06").balance.aeon, 420000);
  }
  // 口座のページ（UFJ）の1年分
  {
    const legacy = { months: [
      { month: "2026-10", ufj: { deposit: 100, items: [{ col: "AE", amount: -1000, memo: "楽天証券へ" }, { col: "AG", amount: -30, memo: "修理" }] }, rakuten: { deposit1: 1000 } },
      { month: "2026-11", ufj: { deposit: 100, items: [{ col: "AE", amount: 500, memo: "旅行", exclude: true }] } },
    ] };
    const settings = { ledgerStartMonth: "2026-12", savings: { routines: { ufj: [{ from: "2000-01", amount: 200 }], aeon: [{ from: "2000-01", amount: 1 }] } } };
    const e = (o) => ({ id: "x", date: "2026-12-20", month: "2026-12", account: "ufj", amount: 0, type: "expense", status: "actual", transferId: null, memo: "", category: "", ...o });
    const run = (ledger, y, cur) => C.accountYear({ months: C.buildMonthly({ legacy, plans: { months: [] }, ledger, settings }), legacy, ledger, settings, moves: C.savingMoves({ legacy, ledger, settings }) }, y, "ufj", cur);
    const L = [e({ id: "a", type: "deposit", amount: 200, forMonth: "2026-12" }), e({ id: "b", amount: -40, memo: "保険" }), e({ id: "c", type: "transfer", transferId: "t", amount: -70 }), e({ id: "d", type: "transfer", transferId: "t", account: "rakuten", amount: 70 })];
    const u = run(L, 2026, "2026-12");
    eq("UFJの1年分: 12か月", u.rows.length, 12);
    eq("UFJの1年分: 目標＝定期貯金の合計", u.goal, 400);
    eq("UFJの1年分: 今年の貯金は楽天と「含めない」を数えない", u.actual, 400 - 30 - 40);
    eq("UFJの1年分: 残高には全部入る", u.rows[11].balance, 100 - 1000 - 30 + 100 + 500 + 200 - 40 - 70);
    eq("UFJの1年分: 数えないもの", u.excluded.map((l) => l.label).join("/"), "楽天証券へ/旅行/楽天証券へ");
    const n = run(L, 2027, "2026-12");
    eq("UFJの来年: 見込みの残高", n.rows[1].balance, u.rows[11].balance + 400);
    eq("UFJの来年: 実績はまだ0", n.actual, 0);
    const p = run([e({ id: "b", amount: -40, memo: "保険" })], 2026, "2026-12");
    eq("UFJの未入金: 残高に入れない", p.rows[11].balance, p.rows[10].balance - 40);
    eq("UFJの未入金: 先の見込みには入れる", run([e({ id: "b", amount: -40 })], 2027, "2026-12").rows[0].balance, p.rows[11].balance + 400);
  }
  // 口座のページ（イオン・楽天証券）: 賞与は定期、そのほかはイレギュラー
  {
    const legacy = { months: [
      { month: '2026-06', aeon: { deposit: 100, items: [{ col: 'T', amount: 50, memo: '賞与' }, { col: 'V', amount: 500, memo: '旅行', exclude: true }, { col: 'X', amount: -1000, memo: '楽天証券へ' }] }, ufj: { deposit: 10, items: [{ col: 'AE', amount: -300, memo: '楽天証券へ' }] }, rakuten: { deposit1: 1000, deposit2: 300, profit: -7 } },
      { month: '2026-11', aeon: { deposit: 100, items: [{ col: 'X', amount: -30, memo: '台湾' }] }, ufj: { deposit: 10 } },
    ] };
    const settings = { ledgerStartMonth: '2026-12', savings: { routines: { aeon: [{ from: '2000-01', amount: 100 }], ufj: [{ from: '2000-01', amount: 10 }] }, bonusExtra: { account: 'aeon', amount: 50, months: [6, 12] } } };
    const run = (ledger, y, acc) => C.accountYear({ months: C.buildMonthly({ legacy, plans: { months: [] }, ledger, settings }), legacy, ledger, settings, moves: C.savingMoves({ legacy, ledger, settings }) }, y, acc, '2026-12');
    const L = [{ id: 'a', memo: '12月分' , amount: 100 }, { id: 'b', memo: '12月分 賞与', amount: 50 }].map((o) => ({ date: '2026-12-20', month: '2026-12', forMonth: '2026-12', account: 'aeon', type: 'deposit', status: 'actual', transferId: null, ...o }));
    const a = run(L, 2026, 'aeon');
    eq('イオン: 目標＝定期貯金＋賞与2回', a.goal, 300 + 100);
    eq('イオン: 目標の内訳', a.goalParts.map((p) => `${p.label}${p.amount}x${p.count}`).join('/'), '定期貯金100x3/賞与50x2');
    eq('イオン: 定期の実績に6月と12月の賞与が入る', a.regular, 400);
    eq('イオン: イレギュラー（含めない・楽天を除く）', a.irregular, -30);
    eq('イオン: 今年の貯金', a.actual, 370);
    eq('イオン: 12月の残高には全部入る', a.rows[11].balance, 100 + 50 + 500 - 1000 + 100 - 30 + 150);
    eq('イオン: 12月の賞与の名前', a.rows[11].lines.map((l) => l.label).join('/'), '定期貯金/賞与');
    const n = run(L, 2027, 'aeon');
    eq('イオンの来年: 6月は定期貯金と賞与に分ける', n.rows[5].lines.map((l) => `${l.label}${l.amount}`).join('/'), '定期貯金100/賞与50');
    eq('イオンの来年: 年末の見込み', n.rows[11].balance, a.rows[11].balance + 100 * 12 + 50 * 2);
    const pf = C.makeProfit({ month: '2026-12', amount: -40, date: '2026-12-20' });
    const r = run([...L, pf], 2026, 'rakuten');
    eq('楽天: 6月の入金はどの銀行からか', r.rows[5].lines.map((l) => `${l.label}${l.amount}`).join('/'), 'イオンから1000/UFJから300/利確・損切り-7');
    eq('楽天: 利確・損切りのあとの残高', r.rows[11].balance, 1293 - 40);
    eq('楽天: 利確・損切りは生活費・手取りに入らない', JSON.stringify([C.summarizeLedger([pf], '2026-12', settings).living, C.summarizeLedger([pf], '2026-12', settings).net]), '[0,null]');
  }
  eq('会計月の日付の範囲', JSON.stringify([C.monthDays('2026-06'), C.monthDays('2026-12')]), '[{"from":"2026-06-15","to":"2026-07-14"},{"from":"2026-12-15","to":"2027-01-14"}]');
  // Excelの頃の月に足した出し入れ
  {
    const legacy = { months: [{ month: '2026-10', aeon: { deposit: 100, items: [{ amount: -30, memo: '香典', added: true }] } }] };
    const settings = { ledgerStartMonth: '2026-12' };
    const d = C.accountYear({ months: C.buildMonthly({ legacy, plans: { months: [] }, ledger: [], settings }), legacy, ledger: [], settings, moves: [] }, 2026, 'aeon', '2026-11');
    eq('足した出し入れ: 残高と実績に入る', `${d.rows[9].balance}|${d.actual}`, '70|70');
    eq('足した出し入れ: 消せる印', d.rows[9].lines.map((l) => !!l.added).join(), 'false,true');
  }
  // バックアップの xlsx
  eq("CRC32（123456789）", XL.crc32(new TextEncoder().encode("123456789")).toString(16), "cbf43926");
  {
    const b = XL.buildXlsx([{ name: "家計簿", rows: [["年", 1], [{ f: "B1*2" }]], freeze: "D4" }]);
    eq("xlsx は zip（PK）で始まる", String.fromCharCode(b[0], b[1]), "PK");
    eq("列の記号→番号（AQ）", XL.colIndex("AQ"), 42);
  }
  // 画面案 第4版
  {
    const wk = C.weekBudgets('2026-12', 55000, 15);
    eq('週の予算: 31日を5つに区切る', wk.length, 5);
    eq('週の予算: 1週間 12,419', wk[0].budget, 12419);
    eq('週の予算: 最後は1/12〜1/14の3日', `${wk[4].from}|${wk[4].to}|${wk[4].days}`, '2027-01-12|2027-01-14|3');
    eq('週の予算: 合計がちょうど月の額', wk.reduce((t, w) => t + w.budget, 0), 55000);
    const S4 = { ledgerStartMonth: '2026-12' };
    const d12 = C.livingItemDefs(S4, '2026-12').filter((x) => x.group === 'budget');
    eq('12月から: 生活費（人＋猫）・タバコ・平日のお小遣い', d12.map((x) => x.name).join('・'), '生活費（人＋猫）・タバコ・平日のお小遣い');
    eq('生活費（人＋猫）は自分と猫と食費の記録を数える', d12[0].cats.join('・'), '生活費（人＋猫）・猫・食費');
    eq('11月まで（Excel）は今までの項目のまま', C.livingItemDefs(S4, '2026-11').filter((x) => x.group === 'budget').map((x) => x.key).join(','), 'cat,food,tobacco,pocket');
    eq('現金枠に足した項目', C.livingItemDefs({ ...S4, living: { custom: [{ key: 'c1', name: '歯医者', from: '2026-12', to: '2026-12', group: 'cash' }] } }, '2026-12').find((x) => x.key === 'c1').group, 'cash');
    const lg4 = { months: [{ month: '2026-01', aeon: { deposit: 110000 }, ufj: { deposit: 35000 } }] };
    const led4 = [{ type: 'deposit', account: 'aeon', forMonth: '2026-12', amount: 310000 }];
    const ys = C.yearSavingByAccount({ settings: S4, legacy: lg4, ledger: led4 }, 2026, (a) => (a === 'aeon' ? 110000 : 35000));
    eq('年の貯金: イオン 見込み（1月 Excel 11万＋12月 11万＋20万）', ys.aeon.plan, 110000 + 310000);
    eq('年の貯金: イオン 実績（1月 Excel＋12月の確保済み）', ys.aeon.actual, 110000 + 310000);
    eq('年の貯金: UFJ 12月は未確保', ys.ufj.actual, 35000);
    const sim = C.simulateAccounts({ settings: S4 }, '2026-12', { aeon: 100, ufj: 10, rakuten: 5 }, 2027, (a) => (a === 'aeon' ? 110000 : 35000));
    eq('シミュレーション: 今年は今の残高のまま', sim[0].total, 115);
    eq('シミュレーション: 翌年 イオン＝12か月＋賞与2回', sim[1].balance.aeon, 100 + 110000 * 12 + 400000);
    eq('シミュレーション: 楽天はそのまま', sim[1].balance.rakuten, 5);
  }
}

// ---------- 照合 ----------
async function readFiles(files) {
  const got = {};
  for (const f of files) {
    const name = f.name.replace(/\.json$/, '');
    got[name] = JSON.parse(await f.text());
  }
  return got;
}

function reconcile({ 'legacy-monthly': legacy, plans, settings, check }) {
  line('<h2>移行データの照合（Excelの計算結果と比べる）</h2>');
  if (!legacy || !plans || !settings || !check) {
    line('4つのファイル（legacy-monthly / plans / settings / check）を選んでください', 'ng');
    return;
  }
  const months = C.buildMonthly({ legacy, plans, ledger: [], settings });
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const checkByMonth = new Map(check.months.map((m) => [m.month, m]));

  // Excel の生活費合計(H) = 生活費 + イオンへの定期貯金 (+ 一部の月だけ UFJ 積立)
  const hOf = (s) => {
    const c = checkByMonth.get(s.month);
    return s.living + s.saving.aeon + (c && c.livingIncludesUfj ? s.saving.ufj : 0);
  };

  // 年ごとの合計
  const rows = [];
  let yOk = 0;
  for (const cy of check.years) {
    const ms = months.filter((m) => m.month.startsWith(String(cy.year)));
    const gross = ms.reduce((a, m) => a + (m.gross || 0), 0);
    const net = ms.reduce((a, m) => a + (m.net || 0), 0);
    const h = ms.reduce((a, m) => a + hOf(m), 0);
    const ok = gross === (cy.gross || 0) && net === (cy.net || 0) && h === (cy.living || 0);
    if (ok) { pass++; yOk++; } else fail++;
    rows.push(`<tr class="${ok ? 'ok' : 'ng'}"><td>${cy.year}</td><td>${C.yen(gross)}</td><td>${C.yen(cy.gross)}</td><td>${C.yen(net)}</td><td>${C.yen(cy.net)}</td><td>${C.yen(h)}</td><td>${C.yen(cy.living)}</td><td>${ok ? '✓' : '✕'}</td></tr>`);
  }
  line(`<table><tr><th>年</th><th>額面(アプリ)</th><th>額面(Excel)</th><th>手取(アプリ)</th><th>手取(Excel)</th><th>生活費H(アプリ)</th><th>生活費H(Excel)</th><th></th></tr>${rows.join('')}</table>`);
  line(`年合計: ${yOk} / ${check.years.length} 年一致`, yOk === check.years.length ? 'ok' : 'ng');

  // 月ごとの残高・資産合計・生活費
  let mOk = 0;
  let mAll = 0;
  const bad = [];
  for (const c of check.months) {
    const s = byMonth.get(c.month);
    if (!s) { bad.push(`${c.month}: アプリに月がない`); continue; }
    const pairs = [['イオン', s.balance.aeon, c.aeon], ['UFJ', s.balance.ufj, c.ufj], ['楽天', s.balance.rakuten, c.rakuten], ['資産合計', s.total, c.total], ['生活費H', hOf(s), c.living]];
    for (const [label, a, e] of pairs) {
      if (e == null) continue; // Excel 側が空欄（2020/8 以前など）
      mAll++;
      if (a === e) mOk++; else bad.push(`${c.month} ${label}: アプリ ${C.yen(a)} / Excel ${C.yen(e)}`);
    }
  }
  if (bad.length) { fail++; bad.slice(0, 30).forEach((b) => line('✕ ' + b, 'ng')); } else pass++;
  line(`月ごとの照合（残高・資産合計・生活費H）: ${mOk} / ${mAll} 項目一致`, mOk === mAll ? 'ok' : 'ng');

  // 2026年11月末（仕様書8章）
  const nov = byMonth.get('2026-11');
  line(`2026年11月末: イオン ${C.yen(nov.balance.aeon)} / UFJ ${C.yen(nov.balance.ufj)} / 楽天(元本) ${C.yen(nov.balance.rakuten)} / 資産合計 ${C.yen(nov.total)}`);
  const cur = C.currentBalances({ legacy, ledger: [], settings });
  eq('取引ゼロのときの現在残高 = 2026年11月末', C.assetTotal(cur.balance, settings), nov.total);

  // タバコの値段を設定しても合計が変わらないこと
  const s2 = JSON.parse(JSON.stringify(settings));
  s2.tobacco = { packsPerDay: 1, prices: [{ from: '2015-01', price: 520 }] };
  const m2 = C.buildMonthly({ legacy, plans, ledger: [], settings: s2 });
  eq('タバコの値段を変えても生活費の合計は同じ', m2.reduce((a, m) => a + m.living, 0), months.reduce((a, m) => a + m.living, 0));
  summary();
}

unitTests();
summary();
// ファイルは何回かに分けて選んでもよい（4つそろったら照合する）
const loaded = {};
document.getElementById('files').addEventListener('change', async (e) => {
  Object.assign(loaded, await readFiles(e.target.files));
  e.target.value = '';
  const names = ['legacy-monthly', 'plans', 'settings', 'check'];
  const missing = names.filter((n) => !loaded[n]);
  if (missing.length) {
    line(`読み込み済み: ${Object.keys(loaded).join(', ')}（あと: ${missing.join(', ')}）`);
    return;
  }
  reconcile(loaded);
});
