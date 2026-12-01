// ============================================================================
// JM MAKER SPORTSWEAR — SALES ANALYTICS, REPORTS & DATABASE UTILITIES MODULE
// Renders Daily, Weekly, Monthly, Annual, Logbook, and Custom Date-Range
// reports, Order Volume & Inventory Movement analytics, CSV/PDF exports,
// JSON database backup & restore recovery, and activity summary.
// ============================================================================

import { STORAGE_KEY } from "../../config/constants";
import { getOwnerSession, isOwnerManager } from "../../services/authService";
import {
  resetOwnerDataInSupabase,
  updateOwnerProfileInSupabase,
} from "../../services/supabaseRepository";
import {
  appendAuditLog,
  loadSystemState,
  pushNotification,
  resetSystemState,
} from "../../store/systemStore";
import type { SalesLogbookEntry, SystemState } from "../../types/system.types";
import {
  computeSalesRevenueBreakdown,
  computeStockStatus,
} from "../../utils/calculations";
import { restoreInputFocus } from "../../utils/dom";
import {
  formatPeso,
  formatTimeNow,
  getTodayIsoDate,
} from "../../utils/formatters";
import type { ModuleContext } from "../moduleTypes";
import {
  aggregateProductSales,
  buildInventoryCsvContent,
  buildMonthlySeries,
  buildPrintableSalesReportHtml,
  buildSalesCsvContent,
  buildYearMonths,
} from "./salesReportMetrics";

type ReportViewMode =
  | "DAILY"
  | "WEEKLY"
  | "MONTHLY"
  | "ANNUAL"
  | "PAYMENTS"
  | "INVENTORY"
  | "LOGBOOK"
  | "CUSTOM";

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const base = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setDate(base.getDate() + deltaDays);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, "0");
  const d = String(base.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function initAnalyticsUtilitiesModule(ctx: ModuleContext): {
  render: () => void;
} {
  const container = document.getElementById("analyticsPageContent");
  const currentYear = new Date().getFullYear();
  const todayIso = getTodayIsoDate();
  const monthsCurrentYear = buildYearMonths(currentYear);

  let viewMode: ReportViewMode = "MONTHLY";
  let selectedDay = todayIso;
  let selectedWeekEnd = todayIso;
  let selectedMonthKey = todayIso.slice(0, 7);
  let customFrom = `${todayIso.slice(0, 7)}-01`;
  let customTo = todayIso;
  let logbookSearch = "";
  let paymentMethodFilter = "ALL";
  let confirmClearLocalData = false;

  function getFilteredEntries(): {
    activeEntries: SalesLogbookEntry[];
    activePeriodLabel: string;
  } {
    const allEntries = ctx.state.salesLogbook || [];
    if (viewMode === "DAILY") {
      return {
        activeEntries: allEntries.filter(
          (e) => (e.isoDate || "") === selectedDay
        ),
        activePeriodLabel: `Daily Summary (${selectedDay})`,
      };
    }
    if (viewMode === "WEEKLY") {
      const weekStart = shiftIsoDate(selectedWeekEnd, -6);
      return {
        activeEntries: allEntries.filter((e) => {
          const d = e.isoDate || "";
          return d >= weekStart && d <= selectedWeekEnd;
        }),
        activePeriodLabel: `Weekly Summary (${weekStart} to ${selectedWeekEnd})`,
      };
    }
    if (viewMode === "MONTHLY") {
      const monthObj =
        monthsCurrentYear.find((m) => m.key === selectedMonthKey) ||
        monthsCurrentYear[new Date().getMonth()];
      return {
        activeEntries: allEntries.filter(
          (e) => (e.isoDate || "").slice(0, 7) === selectedMonthKey
        ),
        activePeriodLabel: monthObj.full,
      };
    }
    if (viewMode === "ANNUAL") {
      return {
        activeEntries: allEntries.filter((e) =>
          (e.isoDate || "").startsWith(String(currentYear))
        ),
        activePeriodLabel: `Full Year ${currentYear} (Actual Recorded Sales)`,
      };
    }
    if (viewMode === "CUSTOM") {
      return {
        activeEntries: allEntries.filter((e) => {
          const d = e.isoDate || "";
          if (customFrom && d < customFrom) return false;
          if (customTo && d > customTo) return false;
          return true;
        }),
        activePeriodLabel: `Custom Range (${customFrom} to ${customTo})`,
      };
    }
    if (viewMode === "PAYMENTS") {
      return {
        activeEntries: allEntries.filter(
          (e) =>
            paymentMethodFilter === "ALL" ||
            (e.paymentMethod || "Cash") === paymentMethodFilter
        ),
        activePeriodLabel:
          paymentMethodFilter === "ALL"
            ? "Complete Payment History Report"
            : `Payment History (${paymentMethodFilter})`,
      };
    }
    if (viewMode === "INVENTORY") {
      return {
        activeEntries: allEntries,
        activePeriodLabel: "Finished Goods Inventory & Stock Movement Report",
      };
    }
    const q = logbookSearch.trim().toLowerCase();
    return {
      activeEntries: allEntries.filter((e) => {
        if (!q) return true;
        return (
          e.logNo.toLowerCase().includes(q) ||
          e.orNumber.toLowerCase().includes(q) ||
          e.clientName.toLowerCase().includes(q) ||
          e.particulars.toLowerCase().includes(q) ||
          e.paymentType.toLowerCase().includes(q) ||
          (e.isoDate || "").toLowerCase().includes(q)
        );
      }),
      activePeriodLabel: "Past Sales Logbook Ledger",
    };
  }

  function render(): void {
    if (!container) return;

    const session = getOwnerSession();
    const canManageDatabaseUtils = isOwnerManager(session);
    const allEntries = ctx.state.salesLogbook || [];
    const monthlySeries = buildMonthlySeries(allEntries, currentYear);
    const { activeEntries, activePeriodLabel } = getFilteredEntries();

    const revBreakdown = computeSalesRevenueBreakdown(activeEntries);
    const productBreakdown = aggregateProductSales(activeEntries);
    const topProduct = productBreakdown[0] || {
      productName: "No sales in selected period",
      categoryLabel: "—",
      qtySold: 0,
      revenue: 0,
      transactions: 0,
    };

    const highestMonth = monthlySeries.reduce(
      (best, m) => (m.revenue > best.revenue ? m : best),
      monthlySeries[new Date().getMonth()] || monthlySeries[0]
    );

    const subnavHtml = `
      <div class="subnav-bar">
        <div class="subnav-tabs">
          <button type="button" class="subnav-btn ${
            viewMode === "DAILY" ? "active" : ""
          }" data-report-mode="DAILY">Daily</button>
          <button type="button" class="subnav-btn ${
            viewMode === "WEEKLY" ? "active" : ""
          }" data-report-mode="WEEKLY">Weekly</button>
          <button type="button" class="subnav-btn ${
            viewMode === "MONTHLY" ? "active" : ""
          }" data-report-mode="MONTHLY">Monthly</button>
          <button type="button" class="subnav-btn ${
            viewMode === "ANNUAL" ? "active" : ""
          }" data-report-mode="ANNUAL">Annual (${currentYear})</button>
          <button type="button" class="subnav-btn ${
            viewMode === "PAYMENTS" ? "active" : ""
          }" data-report-mode="PAYMENTS">Payment History</button>
          <button type="button" class="subnav-btn ${
            viewMode === "INVENTORY" ? "active" : ""
          }" data-report-mode="INVENTORY">Inventory Report</button>
          <button type="button" class="subnav-btn ${
            viewMode === "LOGBOOK" ? "active" : ""
          }" data-report-mode="LOGBOOK">Logbook (${allEntries.length})</button>
          <button type="button" class="subnav-btn ${
            viewMode === "CUSTOM" ? "active" : ""
          }" data-report-mode="CUSTOM">Custom Range</button>
        </div>

        <div class="toolbar-group">
          ${
            viewMode === "DAILY"
              ? `<label for="repDayInput" style="font-size:0.76rem;font-weight:700;color:var(--text-secondary);">Date:</label>
                 <input type="date" id="repDayInput" class="toolbar-input" value="${selectedDay}" />`
              : viewMode === "WEEKLY"
              ? `<label for="repWeekEndInput" style="font-size:0.76rem;font-weight:700;color:var(--text-secondary);">Week Ending:</label>
                 <input type="date" id="repWeekEndInput" class="toolbar-input" value="${selectedWeekEnd}" />`
              : viewMode === "MONTHLY"
              ? `<label for="repMonthSelect" style="font-size:0.76rem;font-weight:700;color:var(--text-secondary);">Month:</label>
                 <select id="repMonthSelect" class="toolbar-input" style="width:auto;">
                   ${monthsCurrentYear
                     .map(
                       (m) =>
                         `<option value="${m.key}" ${
                           m.key === selectedMonthKey ? "selected" : ""
                         }>${m.full}</option>`
                     )
                     .join("")}
                 </select>`
              : viewMode === "CUSTOM"
              ? `<label for="repDateFrom" style="font-size:0.76rem;font-weight:700;">From:</label>
                 <input type="date" id="repDateFrom" class="toolbar-input" value="${customFrom}" />
                 <label for="repDateTo" style="font-size:0.76rem;font-weight:700;">To:</label>
                 <input type="date" id="repDateTo" class="toolbar-input" value="${customTo}" />`
              : ""
          }
          <button type="button" id="anExportCsvBtn" class="btn btn-light btn-sm">
            Export CSV (.csv)
          </button>
          <button type="button" id="anExportPdfBtn" class="btn btn-red btn-sm">
            Print / Export PDF
          </button>
        </div>
      </div>
    `;

    if (viewMode === "PAYMENTS") {
      const paymentRowsHtml =
        activeEntries.length > 0
          ? activeEntries
              .map(
                (entry) => `<tr>
                  <td><strong>${entry.logNo}</strong><br/><small style="color:var(--text-muted);">${entry.orNumber}</small></td>
                  <td>${entry.isoDate}<br/><small style="color:var(--text-muted);">${entry.dateTime}</small></td>
                  <td><strong>${entry.clientName}</strong><br/><small style="color:var(--text-muted);">Ref: ${entry.orderId}</small></td>
                  <td><span class="module-tag tag-blue">${entry.paymentType}</span></td>
                  <td><strong>${entry.paymentMethod || "Cash"}</strong>${
                  entry.referenceNumber
                    ? `<br/><small style="color:var(--text-muted);">Ref #: <code>${entry.referenceNumber}</code></small>`
                    : ""
                }</td>
                  <td><strong style="color:var(--green-text);">${formatPeso(
                    entry.amountPaid,
                    true
                  )}</strong></td>
                  <td>${
                    entry.balanceRemaining === 0
                      ? `<span class="status-pill status-available">Fully Paid</span>`
                      : `<span class="status-pill status-pending">Bal: ${formatPeso(
                          entry.balanceRemaining,
                          true
                        )}</span>`
                  }</td>
                </tr>`
              )
              .join("")
          : `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:18px;">No payment transactions recorded yet.</td></tr>`;

      container.innerHTML = `
        ${subnavHtml}
        <div class="kpi-strip">
          <div class="kpi-box">
            <span class="kpi-label">Cash Collected</span>
            <strong class="kpi-val kpi-green">${formatPeso(revBreakdown.cashTotal, true)}</strong>
            <span class="kpi-meta">Direct cash payments</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">GCash Collected</span>
            <strong class="kpi-val">${formatPeso(revBreakdown.gcashTotal, true)}</strong>
            <span class="kpi-meta">Recorded with customer ref #</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Bank Transfer &amp; Maya</span>
            <strong class="kpi-val">${formatPeso(
              revBreakdown.bankTotal + revBreakdown.mayaTotal,
              true
            )}</strong>
            <span class="kpi-meta">Bank: ${formatPeso(
              revBreakdown.bankTotal
            )} &bull; Maya: ${formatPeso(revBreakdown.mayaTotal)}</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Total Payment Records</span>
            <strong class="kpi-val">${activeEntries.length}</strong>
            <span class="kpi-meta">Total collected: ${formatPeso(
              revBreakdown.totalRevenue,
              true
            )}</span>
          </div>
        </div>
        <section class="module-card">
          <div class="module-top">
            <div>
              <h2>Payment History Report</h2>
              <p class="module-subtitle">Complete payment audit showing Cash, GCash reference numbers, installments, and remaining balances</p>
            </div>
            <div class="toolbar-group">
              <label for="repPayMethodSelect">Method:</label>
              <select id="repPayMethodSelect" class="toolbar-select">
                <option value="ALL" ${paymentMethodFilter === "ALL" ? "selected" : ""}>All Methods</option>
                <option value="Cash" ${paymentMethodFilter === "Cash" ? "selected" : ""}>Cash</option>
                <option value="GCash" ${paymentMethodFilter === "GCash" ? "selected" : ""}>GCash</option>
                <option value="Bank Transfer" ${paymentMethodFilter === "Bank Transfer" ? "selected" : ""}>Bank Transfer</option>
                <option value="Maya" ${paymentMethodFilter === "Maya" ? "selected" : ""}>Maya</option>
              </select>
            </div>
          </div>
          <div class="table-scroll">
            <table class="clean-table">
              <thead>
                <tr>
                  <th>Log / OR No.</th>
                  <th>Payment Date</th>
                  <th>Customer / Order</th>
                  <th>Payment Type</th>
                  <th>Method &amp; Reference #</th>
                  <th>Amount Paid</th>
                  <th>Order Balance Status</th>
                </tr>
              </thead>
              <tbody>${paymentRowsHtml}</tbody>
            </table>
          </div>
        </section>
      `;
      return;
    }

    if (viewMode === "INVENTORY") {
      const invItems = (ctx.state.inventory || []).filter(
        (i) => i.category === "Stock Apparel"
      );
      const movements = ctx.state.inventoryMovements || [];
      const totalStockVal = invItems.reduce(
        (sum, i) => sum + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0),
        0
      );
      const totalStockQty = invItems.reduce(
        (sum, i) => sum + (Number(i.qty) || 0),
        0
      );
      const lowOutCount = invItems.filter(
        (i) => computeStockStatus(i.qty, i.lowStockThreshold ?? 10) !== "In Stock"
      ).length;

      const invRowsHtml =
        invItems.length > 0
          ? invItems
              .map((item) => {
                const st = computeStockStatus(
                  item.qty,
                  item.lowStockThreshold ?? 10
                );
                const cls =
                  st === "Out of Stock"
                    ? "status-out"
                    : st === "Low Stock"
                    ? "status-low-warn"
                    : "status-available";
                return `<tr>
                  <td><strong>${item.itemName}</strong><br/><small style="color:var(--text-muted);">${item.id}</small></td>
                  <td>${item.productSubcategory || "Stock Jersey"}</td>
                  <td>${item.sizeInfo || "Assorted"} &bull; ${
                  item.colorInfo || "Standard"
                }</td>
                  <td><strong>${item.qty} pcs</strong></td>
                  <td>${item.lowStockThreshold ?? 10} pcs</td>
                  <td>${formatPeso(item.unitPrice, true)}</td>
                  <td><strong>${formatPeso(
                    item.qty * (item.unitPrice || 0),
                    true
                  )}</strong></td>
                  <td><span class="status-pill ${cls}">${st}</span></td>
                </tr>`;
              })
              .join("")
          : `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:18px;">No finished goods inventory items yet.</td></tr>`;

      const movRowsHtml =
        movements.length > 0
          ? movements
              .slice(0, 30)
              .map(
                (m) => `<tr>
                  <td><strong>${m.movementCode}</strong><br/><small style="color:var(--text-muted);">${m.timestamp}</small></td>
                  <td><strong>${m.itemName}</strong></td>
                  <td><span class="module-tag tag-blue">${m.movementType}</span></td>
                  <td><strong style="color:${
                    m.qtyChange >= 0 ? "var(--green-text)" : "var(--brand-red)"
                  };">${m.qtyChange > 0 ? `+${m.qtyChange}` : m.qtyChange} pcs</strong></td>
                  <td>${m.previousQty} &rarr; <strong>${m.newQty} pcs</strong></td>
                  <td>${m.reason || "—"} ${
                  m.referenceCode ? `(${m.referenceCode})` : ""
                }</td>
                  <td>${m.actorName}</td>
                </tr>`
              )
              .join("")
          : `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:16px;">No finished goods stock movements recorded yet.</td></tr>`;

      container.innerHTML = `
        ${subnavHtml}
        <div class="kpi-strip">
          <div class="kpi-box">
            <span class="kpi-label">Finished Goods SKUs</span>
            <strong class="kpi-val">${invItems.length}</strong>
            <span class="kpi-meta">Ready-to-sell apparel items</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Total Stock On Hand</span>
            <strong class="kpi-val">${totalStockQty} pcs</strong>
            <span class="kpi-meta">Finished goods only</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Total Inventory Value</span>
            <strong class="kpi-val kpi-green">${formatPeso(totalStockVal, true)}</strong>
            <span class="kpi-meta">At current selling prices</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Low / Out-of-Stock Alerts</span>
            <strong class="kpi-val ${lowOutCount > 0 ? "kpi-red" : ""}">${lowOutCount}</strong>
            <span class="kpi-meta">${movements.length} recorded stock movement(s)</span>
          </div>
        </div>
        <section class="module-card">
          <div class="module-top">
            <h2>Finished Goods Inventory Valuation Report</h2>
            <span class="module-tag tag-green">${invItems.length} Product(s)</span>
          </div>
          <div class="table-scroll">
            <table class="clean-table">
              <thead>
                <tr>
                  <th>Product / SKU</th>
                  <th>Sub-Category</th>
                  <th>Size &amp; Color</th>
                  <th>Qty On Hand</th>
                  <th>Threshold</th>
                  <th>Unit Price</th>
                  <th>Stock Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>${invRowsHtml}</tbody>
            </table>
          </div>
        </section>
        <section class="module-card">
          <div class="module-top">
            <h2>Stock Movement History Report</h2>
            <span class="module-tag tag-blue">${movements.length} Record(s)</span>
          </div>
          <div class="table-scroll">
            <table class="clean-table">
              <thead>
                <tr>
                  <th>Code &amp; Date</th>
                  <th>Product</th>
                  <th>Type</th>
                  <th>Change</th>
                  <th>Before &rarr; After</th>
                  <th>Reason / Ref</th>
                  <th>User</th>
                </tr>
              </thead>
              <tbody>${movRowsHtml}</tbody>
            </table>
          </div>
        </section>
      `;
      return;
    }

    if (viewMode === "LOGBOOK") {
      const logbookRowsHtml =
        activeEntries.length > 0
          ? activeEntries
              .map((entry) => {
                const unitPrice =
                  entry.unitPrice ||
                  Math.round(
                    (Number(entry.amountPaid) || 0) /
                      Math.max(1, Number(entry.qty) || 1)
                  );
                const isStockSale =
                  entry.paymentType === "Walk-In Stock Sale" ||
                  entry.orderId === "STOCK";

                return `<tr>
                  <td><strong>${entry.logNo}</strong><br/><small style="color:var(--text-muted);">${entry.orNumber}</small></td>
                  <td><strong>${entry.isoDate || todayIso}</strong><br/><small style="color:var(--text-muted);">${entry.dateTime}</small></td>
                  <td>
                    <strong>${entry.clientName}</strong><br/>
                    <span class="module-tag ${
                      isStockSale ? "tag-green" : "tag-blue"
                    }" style="font-size:0.66rem;padding:1px 6px;">
                      ${
                        isStockSale
                          ? "Finished Goods Stock"
                          : `Order #${entry.orderId}`
                      }
                    </span>
                  </td>
                  <td><strong>${entry.particulars}</strong><br/><small style="color:var(--text-muted);">${
                  entry.remarks || ""
                }</small></td>
                  <td><strong>${entry.qty} pcs</strong></td>
                  <td>${formatPeso(unitPrice)}</td>
                  <td>
                    <span class="status-pill status-available">${
                      entry.paymentMethod || "Cash"
                    }</span><br/>
                    <small style="color:var(--text-muted);">${
                      entry.paymentType
                    }</small>
                  </td>
                  <td><strong style="color:var(--green-text);font-size:0.94rem;">+${formatPeso(
                    entry.amountPaid,
                    true
                  )}</strong></td>
                </tr>`;
              })
              .join("")
          : `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:20px;">No past sales logbook records match your search.</td></tr>`;

      container.innerHTML = `
        ${subnavHtml}

        <div class="kpi-strip">
          <div class="kpi-box">
            <span class="kpi-label">Total Logbook Revenue</span>
            <strong class="kpi-val kpi-green">${formatPeso(
              revBreakdown.totalRevenue,
              true
            )}</strong>
            <span class="kpi-meta">Exact sum of ${activeEntries.length} logbook entries</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Custom Orders Revenue</span>
            <strong class="kpi-val">${formatPeso(
              revBreakdown.customOrdersRevenue,
              true
            )}</strong>
            <span class="kpi-meta">${revBreakdown.customOrdersTxns} custom order payment(s)</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Finished Goods Stock Revenue</span>
            <strong class="kpi-val">${formatPeso(
              revBreakdown.stockSalesRevenue,
              true
            )}</strong>
            <span class="kpi-meta">${revBreakdown.stockSalesTxns} walk-in stock sale(s)</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">Total Units Sold</span>
            <strong class="kpi-val">${revBreakdown.totalUnitsSold} pcs</strong>
            <span class="kpi-meta">Across all recorded transactions</span>
          </div>
        </div>

        <section class="module-card">
          <div class="module-top">
            <div>
              <h2>Past Sales Logbook — Complete Transaction Ledger</h2>
              <p class="module-subtitle">
                Every sale recorded in Custom Orders &amp; POS or Finished Goods Inventory appears here and directly totals into your Sales Revenue.
              </p>
            </div>
            <div class="toolbar-group">
              <input
                type="search"
                id="repLogbookSearchInput"
                class="toolbar-input"
                placeholder="Search OR #, customer, product, date..."
                value="${logbookSearch}"
              />
              <button type="button" class="btn btn-light btn-sm" id="repOpenFullLogbookBtn">
                Record New Walk-In Sale &rarr;
              </button>
            </div>
          </div>

          <div class="table-scroll">
            <table class="clean-table">
              <thead>
                <tr>
                  <th>Log / OR No.</th>
                  <th>Transaction Date</th>
                  <th>Customer / Source</th>
                  <th>Item / Particulars</th>
                  <th>Qty</th>
                  <th>Unit Price</th>
                  <th>Payment Method</th>
                  <th>Amount Paid (Revenue)</th>
                </tr>
              </thead>
              <tbody>${logbookRowsHtml}</tbody>
            </table>
          </div>
        </section>
      `;
      return;
    }

    const totalProductRev = Math.max(
      1,
      productBreakdown.reduce((s, p) => s + p.revenue, 0)
    );
    const maxProductRev = Math.max(
      1,
      ...productBreakdown.map((p) => p.revenue)
    );

    const productRowsHtml =
      productBreakdown.length > 0
        ? productBreakdown
            .map((p) => {
              const sharePct = Math.round((p.revenue / totalProductRev) * 100);
              return `<tr>
                <td><strong>${p.productName}</strong></td>
                <td><span class="module-tag ${
                  p.categoryLabel.includes("Stock") ? "tag-green" : "tag-blue"
                }">${p.categoryLabel}</span></td>
                <td>${p.transactions} txn(s)</td>
                <td><strong>${p.qtySold} pcs</strong></td>
                <td><strong style="color:var(--green-text);">${formatPeso(
                  p.revenue,
                  true
                )}</strong></td>
                <td><span class="status-pill status-available">${sharePct}% of revenue</span></td>
              </tr>`;
            })
            .join("")
        : `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:16px;">No recorded sales in ${activePeriodLabel}.</td></tr>`;

    const itemizedTransactionRowsHtml =
      activeEntries.length > 0
        ? activeEntries
            .map((e) => {
              const isStock =
                e.paymentType === "Walk-In Stock Sale" || e.orderId === "STOCK";
              return `<tr>
                <td><strong>${e.logNo}</strong> <small style="color:var(--text-muted);">(${
                e.orNumber
              })</small></td>
                <td>${e.isoDate || todayIso}</td>
                <td><strong>${e.clientName}</strong></td>
                <td>${e.particulars}</td>
                <td>
                  <span class="module-tag ${
                    isStock ? "tag-green" : "tag-blue"
                  }">
                    ${isStock ? "Finished Goods Stock" : e.paymentType}
                  </span>
                </td>
                <td>${e.paymentMethod || "Cash"}</td>
                <td><strong>${e.qty} pcs</strong></td>
                <td><strong style="color:var(--green-text);">+${formatPeso(
                  e.amountPaid,
                  true
                )}</strong></td>
              </tr>`;
            })
            .join("")
        : `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:16px;">No transactions recorded for ${activePeriodLabel}.</td></tr>`;

    const productComparisonBarsHtml =
      productBreakdown.length > 0
        ? productBreakdown
            .slice(0, 6)
            .map((p) => {
              const widthPct = Math.max(
                8,
                Math.round((p.revenue / maxProductRev) * 100)
              );
              return `<div class="horiz-chart-item">
                <div class="horiz-chart-head">
                  <strong>${p.productName}</strong>
                  <span><strong>${formatPeso(
                    p.revenue,
                    true
                  )}</strong> (${p.qtySold} pcs)</span>
                </div>
                <div class="horiz-chart-track">
                  <div class="horiz-chart-fill" style="width:${widthPct}%;"></div>
                </div>
              </div>`;
            })
            .join("")
        : `<p style="color:var(--text-muted);font-size:0.82rem;padding:12px 0;">No product sales recorded in ${activePeriodLabel} yet.</p>`;

    const barChartData =
      viewMode === "ANNUAL"
        ? monthlySeries.map((m) => ({
            label: m.monthShort,
            value: m.revenue,
            sub: `${m.transactions} txns (${m.unitsSold} pcs)`,
            isPeak: m.revenue > 0 && m.monthKey === highestMonth.monthKey,
          }))
        : activeEntries
            .slice()
            .reverse()
            .map((e) => ({
              label: e.logNo.replace(`TXN-${currentYear}-`, "#"),
              value: Number(e.amountPaid) || 0,
              sub: `${e.clientName} (${e.qty} pcs)`,
              isPeak: false,
            }));

    const maxBarVal = Math.max(1, ...barChartData.map((d) => d.value));
    const verticalBarsHtml =
      barChartData.length > 0
        ? barChartData
            .map((d) => {
              const heightPct =
                d.value > 0
                  ? Math.max(12, Math.round((d.value / maxBarVal) * 100))
                  : 4;
              return `<div class="chart-bar-col" title="${d.label}: ${formatPeso(
                d.value,
                true
              )} — ${d.sub}">
                <span class="chart-bar-val">${
                  d.value > 0 ? formatPeso(d.value) : "\u20B10"
                }</span>
                <div class="chart-bar-fill ${
                  d.isPeak ? "bar-peak" : ""
                }" style="height:${heightPct}%;opacity:${
                d.value > 0 ? "1" : "0.25"
              };"></div>
                <span class="chart-bar-label">${d.label}</span>
              </div>`;
            })
            .join("")
        : `<p style="color:var(--text-muted);font-size:0.82rem;margin:auto;">No recorded transactions in this period.</p>`;

    const monthsWithSales = monthlySeries.filter((m) => m.transactions > 0);
    const annualMonthlyRowsHtml =
      monthsWithSales.length > 0
        ? monthsWithSales
            .map(
              (m) => `<tr>
                <td><strong>${m.monthFull}</strong> ${
                m.revenue > 0 && m.monthKey === highestMonth.monthKey
                  ? `<span class="status-pill status-available">Top Month</span>`
                  : ""
              }</td>
                <td>${m.transactions} recorded transaction(s)</td>
                <td><strong>${m.unitsSold} pcs</strong></td>
                <td><strong style="color:var(--green-text);">${formatPeso(
                  m.revenue,
                  true
                )}</strong></td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:16px;">No recorded sales in ${currentYear} yet.</td></tr>`;

    const allOrders = ctx.state.orders || [];
    const activePipelineOrders = allOrders.filter(
      (o) => o.stage !== "Released" && o.stage !== "Cancelled"
    ).length;
    const fulfilledOrdersCount = allOrders.filter(
      (o) => o.stage === "Released"
    ).length;
    const cancelledOrdersCount = allOrders.filter(
      (o) => o.stage === "Cancelled"
    ).length;
    const stockApparelItems = (ctx.state.inventory || []).filter(
      (i) => i.category === "Stock Apparel"
    );
    const totalStockOnHand = stockApparelItems.reduce(
      (sum, i) => sum + (Number(i.qty) || 0),
      0
    );
    const lowOrOutStockItems = stockApparelItems.filter(
      (i) => computeStockStatus(i.qty, i.lowStockThreshold || 10) !== "In Stock"
    ).length;
    const pendingReleaseCustomQty = (ctx.state.inventory || [])
      .filter((i) => i.category === "Completed Custom")
      .reduce((sum, i) => sum + (Number(i.qty) || 0), 0);

    const auditRows =
      ctx.state.auditLogs.length > 0
        ? ctx.state.auditLogs
            .slice(0, 8)
            .map(
              (log) => `<tr>
              <td style="white-space:nowrap;"><strong>${log.timestamp}</strong></td>
              <td><strong>${log.actorName || "JM Maker Owner/Manager"}</strong></td>
              <td><span class="module-tag tag-red">${log.module}</span></td>
              <td>${log.action}</td>
            </tr>`
            )
            .join("")
        : `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:16px;">No system activity recorded yet.</td></tr>`;

    container.innerHTML = `
      ${subnavHtml}

      <div class="kpi-strip">
        <div class="kpi-box">
          <span class="kpi-label">${
            viewMode === "DAILY"
              ? `Daily Revenue (${selectedDay})`
              : viewMode === "WEEKLY"
              ? "7-Day Weekly Revenue"
              : viewMode === "ANNUAL"
              ? `Total Annual Revenue (${currentYear})`
              : viewMode === "MONTHLY"
              ? `Monthly Revenue (${activePeriodLabel})`
              : "Selected Range Revenue"
          }</span>
          <strong class="kpi-val kpi-green">${formatPeso(
            revBreakdown.totalRevenue,
            true
          )}</strong>
          <span class="kpi-meta">From ${
            revBreakdown.totalTransactions
          } actual logbook transaction(s)</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">Custom Team Orders Revenue</span>
          <strong class="kpi-val">${formatPeso(
            revBreakdown.customOrdersRevenue,
            true
          )}</strong>
          <span class="kpi-meta">${
            revBreakdown.customOrdersTxns
          } order payment(s) &bull; ${revBreakdown.customOrdersUnits} pcs</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">Finished Goods Stock Revenue</span>
          <strong class="kpi-val">${formatPeso(
            revBreakdown.stockSalesRevenue,
            true
          )}</strong>
          <span class="kpi-meta">${
            revBreakdown.stockSalesTxns
          } stock sale(s) &bull; ${revBreakdown.stockSalesUnits} pcs</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">Total Products Sold</span>
          <strong class="kpi-val">${revBreakdown.totalUnitsSold} pcs</strong>
          <span class="kpi-meta">Top: ${topProduct.productName}</span>
        </div>
      </div>

      <section class="module-card">
        <div class="module-top">
          <div>
            <h2>Sales Revenue Breakdown (${activePeriodLabel})</h2>
            <p class="module-subtitle">
              Exact calculation showing how your ${formatPeso(
                revBreakdown.totalRevenue,
                true
              )} revenue is computed from recorded transactions
            </p>
          </div>
          <button type="button" class="btn btn-light btn-sm" data-report-mode="LOGBOOK">
            View Past Sales Logbook &rarr;
          </button>
        </div>

        <div class="form-grid-3">
          <div class="revenue-block">
            <span class="billing-caption">1. Custom Team Orders (POS)</span>
            <strong class="revenue-figure" style="font-size:1.1rem;">${formatPeso(
              revBreakdown.customOrdersRevenue,
              true
            )}</strong>
            <small style="display:block;color:var(--text-muted);margin-top:3px;">
              ${
                revBreakdown.customOrdersTxns
              } payment(s) recorded (Downpayments, Balances &amp; Full Payments)
            </small>
          </div>
          <div class="revenue-block">
            <span class="billing-caption">2. Finished Goods Stock Sales</span>
            <strong class="revenue-figure" style="font-size:1.1rem;">${formatPeso(
              revBreakdown.stockSalesRevenue,
              true
            )}</strong>
            <small style="display:block;color:var(--text-muted);margin-top:3px;">
              ${
                revBreakdown.stockSalesTxns
              } walk-in ready-made stock sale(s) (${revBreakdown.stockSalesUnits} pcs)
            </small>
          </div>
          <div class="revenue-block">
            <span class="billing-caption">3. Breakdown by Payment Method</span>
            <div style="font-size:0.81rem;display:flex;flex-direction:column;gap:3px;margin-top:4px;">
              <div style="display:flex;justify-content:space-between;">
                <span>Cash Payments:</span>
                <strong>${formatPeso(revBreakdown.cashTotal, true)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;">
                <span>GCash Transfers:</span>
                <strong>${formatPeso(revBreakdown.gcashTotal, true)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;">
                <span>Maya Payments:</span>
                <strong>${formatPeso(revBreakdown.mayaTotal, true)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;">
                <span>Bank Transfers:</span>
                <strong>${formatPeso(revBreakdown.bankTotal, true)}</strong>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="control-grid">
        <section class="module-card">
          <div class="module-top">
            <div>
              <h2>${
                viewMode === "ANNUAL"
                  ? `Annual Sales Chart (Jan – Dec ${currentYear} Actual Logbook Totals)`
                  : "Recorded Transactions Chart"
              }</h2>
              <p class="module-subtitle">
                ${
                  viewMode === "ANNUAL"
                    ? "Only months with actual recorded sales in your logbook show revenue above \u20B10"
                    : "Each bar represents an actual recorded transaction in this period"
                }
              </p>
            </div>
            <span class="module-tag tag-green">${formatPeso(
              revBreakdown.totalRevenue,
              true
            )}</span>
          </div>
          <div class="chart-bars-wrap">${verticalBarsHtml}</div>
        </section>

        <section class="module-card">
          <div class="module-top">
            <div>
              <h2>Revenue by Product / Apparel Package</h2>
              <p class="module-subtitle">Calculated directly from recorded sales transactions</p>
            </div>
            <span class="module-tag tag-red">${productBreakdown.length} Product Type(s)</span>
          </div>
          <div class="horiz-chart-list">${productComparisonBarsHtml}</div>
        </section>
      </div>

      <section class="module-card">
        <div class="module-top">
          <div>
            <h2>Itemized Transactions Included in This Revenue (${
              activeEntries.length
            } Records)</h2>
            <p class="module-subtitle">
              Every transaction listed below adds up to the ${formatPeso(
                revBreakdown.totalRevenue,
                true
              )} total shown above
            </p>
          </div>
          <span class="module-tag tag-green">Total = ${formatPeso(
            revBreakdown.totalRevenue,
            true
          )}</span>
        </div>
        <div class="table-scroll">
          <table class="clean-table">
            <thead>
              <tr>
                <th>Log / OR No.</th>
                <th>Date</th>
                <th>Customer / Team</th>
                <th>Product / Particulars</th>
                <th>Category / Type</th>
                <th>Method</th>
                <th>Qty</th>
                <th>Amount Paid</th>
              </tr>
            </thead>
            <tbody>${itemizedTransactionRowsHtml}</tbody>
          </table>
        </div>
      </section>

      <section class="module-card">
        <div class="module-top">
          <h2>Product Sales Summary Breakdown</h2>
          <span class="module-tag tag-blue">Grouped by Product</span>
        </div>
        <div class="table-scroll">
          <table class="clean-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Transactions</th>
                <th>Quantity Sold</th>
                <th>Total Revenue</th>
                <th>Revenue Share</th>
              </tr>
            </thead>
            <tbody>${productRowsHtml}</tbody>
          </table>
        </div>
      </section>

      ${
        viewMode === "ANNUAL"
          ? `<section class="module-card">
              <div class="module-top">
                <h2>Monthly Ledger Summary (${currentYear})</h2>
                <span class="module-tag tag-green">Actual Logbook Totals</span>
              </div>
              <div class="table-scroll">
                <table class="clean-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Recorded Transactions</th>
                      <th>Products Sold</th>
                      <th>Monthly Revenue</th>
                    </tr>
                  </thead>
                  <tbody>${annualMonthlyRowsHtml}</tbody>
                </table>
              </div>
            </section>`
          : ""
      }

      <section class="module-card">
        <div class="module-top">
          <div>
            <h2>Order Volume &amp; Inventory Movement Overview</h2>
            <p class="module-subtitle">
              Real-time order pipeline volume and finished-goods stock turnover metrics (Objective 5 &amp; Interview Q20)
            </p>
          </div>
          <span class="module-tag tag-blue">${allOrders.length} Total Order(s)</span>
        </div>
        <div class="form-grid-4">
          <div class="revenue-block">
            <span class="billing-caption">Custom Order Volume</span>
            <strong class="revenue-figure">${allOrders.length} Orders</strong>
            <small style="display:block;color:var(--text-muted);margin-top:3px;">
              ${activePipelineOrders} active &bull; ${fulfilledOrdersCount} fulfilled &bull; ${cancelledOrdersCount} cancelled
            </small>
          </div>
          <div class="revenue-block">
            <span class="billing-caption">Finished Stock On Hand</span>
            <strong class="revenue-figure">${totalStockOnHand} pcs</strong>
            <small style="display:block;color:var(--text-muted);margin-top:3px;">
              Across ${stockApparelItems.length} product SKU(s) &bull; ${lowOrOutStockItems} low/out alert(s)
            </small>
          </div>
          <div class="revenue-block">
            <span class="billing-caption">Inventory Outflow (Period)</span>
            <strong class="revenue-figure">${revBreakdown.totalUnitsSold} pcs</strong>
            <small style="display:block;color:var(--text-muted);margin-top:3px;">
              ${revBreakdown.customOrdersUnits} custom &bull; ${revBreakdown.stockSalesUnits} walk-in stock
            </small>
          </div>
          <div class="revenue-block">
            <span class="billing-caption">Ready-for-Pickup Staging</span>
            <strong class="revenue-figure">${pendingReleaseCustomQty} pcs</strong>
            <small style="display:block;color:var(--text-muted);margin-top:3px;">
              Completed custom sets awaiting customer pickup
            </small>
          </div>
        </div>
      </section>

      <div class="control-grid">
        <section class="module-card">
          <div class="module-top">
            <h2>Database Backup, Recovery &amp; Reset</h2>
            <span class="module-tag tag-green">Last: ${
              ctx.state.lastBackupTime
            }</span>
          </div>
          <p class="module-subtitle">
            Download a full JSON backup snapshot, restore a previously saved backup file for disaster recovery (Objective 6), or reset temporary test records.
          </p>
          <input type="file" id="anRestoreJsonInput" accept="application/json,.json" hidden />
          ${
            canManageDatabaseUtils
              ? `<div class="form-grid-3">
                  <button type="button" id="anBackupJsonBtn" class="btn btn-utility">
                    Download Backup (.JSON)
                  </button>
                  <button type="button" id="anRestoreJsonBtn" class="btn btn-utility">
                    Restore Backup (.JSON)
                  </button>
                  <button type="button" id="anClearLocalDataBtn" class="btn ${
                    confirmClearLocalData ? "btn-red" : "btn-danger-outline"
                  }">
                    ${
                      confirmClearLocalData
                        ? "Click Again to Confirm Clear All"
                        : "Clear Local Test Data"
                    }
                  </button>
                </div>`
              : `<p style="font-size:0.8rem;color:var(--text-muted);">
                  Database backup, restore, and data reset utilities are restricted to the <strong>Owner/Manager</strong> account.
                </p>`
          }
        </section>

        <section class="module-card">
          <div class="module-top">
            <h2>Recent System Activity</h2>
            <div class="toolbar-group">
              <span class="module-tag tag-red">${ctx.state.auditLogs.length}</span>
              <button type="button" id="anOpenAuditTrailBtn" class="btn btn-light btn-sm">
                Full Audit Trail &rarr;
              </button>
            </div>
          </div>
          <div class="table-scroll">
            <table class="clean-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>User</th>
                  <th>Module</th>
                  <th>Activity</th>
                </tr>
              </thead>
              <tbody>${auditRows}</tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  container?.addEventListener("input", (e) => {
    const target = e.target as HTMLElement;
    if (target.id === "repLogbookSearchInput") {
      logbookSearch = (target as HTMLInputElement).value;
      render();
      restoreInputFocus("repLogbookSearchInput");
    }
  });

  container?.addEventListener("change", async (e) => {
    const target = e.target as HTMLElement;
    if (target.id === "repDayInput") {
      selectedDay = (target as HTMLInputElement).value || todayIso;
      render();
    } else if (target.id === "repWeekEndInput") {
      selectedWeekEnd = (target as HTMLInputElement).value || todayIso;
      render();
    } else if (target.id === "repMonthSelect") {
      selectedMonthKey = (target as HTMLSelectElement).value;
      render();
    } else if (target.id === "repDateFrom") {
      customFrom = (target as HTMLInputElement).value;
      render();
    } else if (target.id === "repPayMethodSelect") {
      paymentMethodFilter = (target as HTMLSelectElement).value || "ALL";
      render();
    } else if (target.id === "repDateTo") {
      customTo = (target as HTMLInputElement).value;
      render();
    } else if (target.id === "anRestoreJsonInput") {
      if (!isOwnerManager(getOwnerSession())) {
        ctx.showToast("Only the Owner/Manager can restore database backups.");
        return;
      }
      const file = (target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as Partial<SystemState>;
        if (
          !parsed ||
          typeof parsed !== "object" ||
          !Array.isArray(parsed.orders) ||
          !Array.isArray(parsed.inventory) ||
          !Array.isArray(parsed.salesLogbook)
        ) {
          ctx.showToast(
            "Invalid backup file: expected JM Maker JSON snapshot with orders, inventory, and salesLogbook."
          );
          return;
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        const normalized = loadSystemState();
        Object.assign(ctx.state, normalized);
        appendAuditLog(
          ctx.state,
          "Backup",
          `Restored store database backup from "${file.name}" (${ctx.state.orders.length} orders, ${ctx.state.inventory.length} stock items, ${ctx.state.salesLogbook.length} sales entries).`,
          { actionType: "backup" }
        );
        pushNotification(ctx.state, {
          title: "Database Backup Restored",
          message: `Successfully recovered store records from "${file.name}".`,
          category: "Store",
          severity: "success",
          targetPage: "analytics",
        });
        ctx.refreshAll();
        ctx.showToast(`Restored database snapshot from "${file.name}".`);
      } catch {
        ctx.showToast("Could not read JSON backup file. Please verify the file format.");
      }
    }
  });

  container?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;

    const modeBtn = target.closest(
      "[data-report-mode]"
    ) as HTMLElement | null;
    if (modeBtn) {
      viewMode = modeBtn.getAttribute("data-report-mode") as ReportViewMode;
      render();
      return;
    }

    if (target.id === "repOpenFullLogbookBtn") {
      ctx.navigateTo("sales-logbook");
      return;
    }

    if (target.id === "anOpenAuditTrailBtn") {
      ctx.navigateTo("staff-monitoring");
      return;
    }

    if (target.id === "anRestoreJsonBtn") {
      if (!isOwnerManager(getOwnerSession())) {
        ctx.showToast("Only the Owner/Manager can restore database backups.");
        return;
      }
      (
        document.getElementById("anRestoreJsonInput") as HTMLInputElement | null
      )?.click();
      return;
    }

    if (target.id === "anBackupJsonBtn") {
      if (!isOwnerManager(getOwnerSession())) {
        ctx.showToast("Only the Owner/Manager can download database backups.");
        return;
      }
      ctx.state.lastBackupTime = formatTimeNow();
      const session = getOwnerSession();
      if (session?.userId) {
        void updateOwnerProfileInSupabase(session.userId, {
          lastBackupAt: new Date().toISOString(),
        });
      }
      appendAuditLog(
        ctx.state,
        "Backup",
        `Downloaded store data backup (.JSON) at ${ctx.state.lastBackupTime}.`,
        { actionType: "backup" }
      );
      pushNotification(ctx.state, {
        title: "Store Backup Downloaded",
        message: `Saved store backup at ${ctx.state.lastBackupTime}.`,
        category: "Store",
        severity: "success",
        targetPage: "analytics",
      });
      ctx.refreshAll();

      const blob = new Blob([JSON.stringify(ctx.state, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jm-maker-sportswear-backup-${getTodayIsoDate()}.json`;
      a.click();
      URL.revokeObjectURL(url);

      ctx.showToast(`Backup downloaded (${ctx.state.lastBackupTime}).`);
      return;
    }

    if (target.id === "anClearLocalDataBtn") {
      if (!isOwnerManager(getOwnerSession())) {
        ctx.showToast("Only the Owner/Manager can clear store data.");
        return;
      }
      if (!confirmClearLocalData) {
        confirmClearLocalData = true;
        render();
        ctx.showToast(
          "Click 'Click Again to Confirm Clear All' to reset all local test records back to an empty state."
        );
        return;
      }
      confirmClearLocalData = false;
      void resetOwnerDataInSupabase();
      const fresh = resetSystemState();
      Object.assign(ctx.state, fresh);
      ctx.refreshAll();
      ctx.showToast(
        "Cleared all local test records. System restored to clean empty initial state."
      );
      return;
    }

    if (target.id === "anExportCsvBtn") {
      if (viewMode === "INVENTORY") {
        const csv = buildInventoryCsvContent(
          ctx.state.inventory || [],
          ctx.state.inventoryMovements || []
        );
        appendAuditLog(
          ctx.state,
          "Reports",
          `Exported Finished Goods Inventory & Stock Movement CSV (${
            (ctx.state.inventory || []).length
          } items, ${(ctx.state.inventoryMovements || []).length} movements).`,
          { actionType: "system" }
        );
        ctx.refreshAll();
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `jm-maker-inventory-report-${getTodayIsoDate()}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        ctx.showToast("Exported Finished Goods Inventory & Movement CSV.");
        return;
      }

      const { activeEntries, activePeriodLabel } = getFilteredEntries();
      const csv = buildSalesCsvContent(activeEntries);
      appendAuditLog(
        ctx.state,
        "Reports",
        `Exported ${viewMode} CSV Sales Summary (${activePeriodLabel}, ${activeEntries.length} rows).`,
        { actionType: "system" }
      );
      ctx.refreshAll();

      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jm-maker-sales-${viewMode.toLowerCase()}-${getTodayIsoDate()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      ctx.showToast(`Exported ${viewMode} CSV report (${activeEntries.length} entries).`);
      return;
    }

    if (target.id === "anExportPdfBtn") {
      const { activeEntries, activePeriodLabel } = getFilteredEntries();
      appendAuditLog(
        ctx.state,
        "Reports",
        `Exported ${viewMode} PDF Sales Report (${activePeriodLabel}).`,
        { actionType: "system" }
      );
      ctx.refreshAll();
      ctx.printHtml(
        buildPrintableSalesReportHtml(
          activeEntries.length > 0 ? activeEntries : ctx.state.salesLogbook
        )
      );
    }
  });

  return { render };
}
