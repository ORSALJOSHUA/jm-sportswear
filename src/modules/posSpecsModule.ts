// ============================================================================
// JM MAKER SPORTSWEAR — CUSTOM ORDERS & POS MODULE
// Creates and customizes team sublimation orders with live auto-computed
// totals (+₱50 per XXL+), jersey template upload, invoice printing, and
// direct sync with Payment Proofs verification links.
// ============================================================================

import {
  ORDER_PACKAGE_OPTIONS,
  SUBLIMATION_PRICES,
  XXL_SURCHARGE_PER_PIECE,
} from "../config/constants";
import { getOwnerSession } from "../services/authService";
import { paymentAdapter } from "../services/paymentAdapter";
import { generateNextFourDigitOrderId } from "../services/paymentLinkService";
import { isPaymentLinkExpired } from "../services/paymentValidation";
import {
  appendAuditLog,
  appendLogbookEntry,
  createEmptyFulfillmentChecklist,
  findOrCreateCustomer,
  getSelectedOrder,
  hasDuplicatePaymentReference,
  normalizePaymentRef,
  pushNotification,
  recordManualOrderPayment,
  syncCustomOrderInventory,
} from "../store/systemStore";
import type {
  CustomOrder,
  PaymentMethod,
  SizeBreakdown,
} from "../types/system.types";
import {
  computeOrderPaymentStatus,
  computeOrderTotals,
} from "../utils/calculations";
import { copyToClipboard, handleImagePreviewClick } from "../utils/dom";
import {
  formatPeso,
  formatSizeSummary,
  formatStageEcommerce,
  getTodayIsoDate,
} from "../utils/formatters";
import { compressImageFile } from "../utils/imageCompressor";
import { logError } from "../utils/logger";
import type { ModuleContext } from "./moduleTypes";

const LIVE_CALC_INPUT_IDS = new Set([
  "pSizeXS",
  "pSizeS",
  "pSizeM",
  "pSizeL",
  "pSizeXL",
  "pSizeXXL",
  "posSublimationSelect",
  "posDiscountInput",
  "posInitialPaidInput",
]);

export function initPosSpecsModule(ctx: ModuleContext): { render: () => void } {
  const container = document.getElementById("posSpecsPageContent");
  let formMode: "edit" | "create" = "create";
  let draftNewTemplateImg: string | undefined;
  let draftNewTemplateName: string | undefined;

  function render(): void {
    if (!container) return;
    const activeOrder = getSelectedOrder(ctx.state);
    if (!activeOrder) formMode = "create";

    const balance = activeOrder
      ? Math.max(0, activeOrder.totalAmount - activeOrder.amountPaid)
      : 0;

    const orderOptions =
      ctx.state.orders.length > 0
        ? ctx.state.orders
            .map(
              (o) =>
                `<option value="${o.id}" ${
                  activeOrder && o.id === activeOrder.id ? "selected" : ""
                }>Order #${o.id} — ${o.clientName} (${formatStageEcommerce(
                  o.stage
                )})</option>`
            )
            .join("")
        : `<option value="">No custom orders yet</option>`;

    const packageList = [...ORDER_PACKAGE_OPTIONS];
    if (
      formMode === "edit" &&
      activeOrder &&
      !packageList.some((p) => p.label === activeOrder.sublimationType)
    ) {
      packageList.unshift({
        label: activeOrder.sublimationType,
        price: activeOrder.unitPrice,
      });
    }

    const subOptions = packageList
      .map(({ label, price }) => {
        const selected =
          formMode === "edit" &&
          activeOrder &&
          activeOrder.sublimationType === label
            ? "selected"
            : "";
        return `<option value="${label}" ${selected}>${label} — ${formatPeso(
          price
        )}/pc</option>`;
      })
      .join("");

    const s: SizeBreakdown =
      formMode === "create" || !activeOrder
        ? { XS: 0, S: 0, M: 0, L: 0, XL: 0, XXL: 0 }
        : activeOrder.sizes;

    const currentUnitPrice =
      formMode === "create" || !activeOrder
        ? ORDER_PACKAGE_OPTIONS[0].price
        : SUBLIMATION_PRICES[activeOrder.sublimationType] ||
          activeOrder.unitPrice;
    const currentDiscount =
      formMode === "create" || !activeOrder
        ? 0
        : Math.max(0, Number(activeOrder.discountAmount) || 0);
    const computed = computeOrderTotals(s, currentUnitPrice, currentDiscount);

    const activeStaffList = (ctx.state.staffMembers || []).filter(
      (st) => st.accountStatus === "Active"
    );
    const assignedStaffObj = activeOrder?.assignedStaffId
      ? (ctx.state.staffMembers || []).find(
          (st) => st.id === activeOrder.assignedStaffId
        )
      : undefined;
    const staffAssignOptions = activeStaffList
      .map((st) => {
        const selected =
          formMode === "edit" && activeOrder?.assignedStaffId === st.id
            ? "selected"
            : "";
        return `<option value="${st.id}" ${selected}>${st.fullName} — ${st.positionTitle}</option>`;
      })
      .join("");

    const currentTemplateImg =
      formMode === "create" || !activeOrder
        ? draftNewTemplateImg
        : activeOrder.jerseyTemplateImage;
    const currentTemplateName =
      formMode === "create" || !activeOrder
        ? draftNewTemplateName
        : activeOrder.jerseyTemplateName;

    const orderPayments = activeOrder
      ? (ctx.state.salesLogbook || []).filter(
          (entry) => entry.orderId === `#${activeOrder.id}`
        )
      : [];
    const orderPaymentStatus = activeOrder
      ? computeOrderPaymentStatus(activeOrder.totalAmount, activeOrder.amountPaid)
      : "Unpaid";
    const orderPayTagClass =
      orderPaymentStatus === "Fully Paid"
        ? "tag-green"
        : orderPaymentStatus === "Partially Paid"
        ? "tag-amber"
        : "tag-red";
    const activeOrderLink = activeOrder
      ? (ctx.state.paymentVerificationLinks || []).find(
          (l) =>
            l.orderId === activeOrder.id &&
            l.status !== "Revoked" &&
            !isPaymentLinkExpired(l)
        )
      : undefined;
    const pendingProofForOrder = activeOrder
      ? (ctx.state.paymentProofSubmissions || []).find(
          (sub) =>
            sub.orderId === activeOrder.id &&
            sub.status === "Pending Verification"
        )
      : undefined;

    const customerPickerOptions = (ctx.state.customers || [])
      .map((c) => {
        const sel =
          formMode === "edit" && activeOrder?.customerId === c.id
            ? "selected"
            : "";
        return `<option value="${c.id}" ${sel}>${c.fullName}${
          c.contactNumber ? ` (${c.contactNumber})` : ""
        }</option>`;
      })
      .join("");

    const storePaymentLink = (ctx.state.storePaymentLink || "").trim();
    const storePaymentLinkLabel =
      ctx.state.storePaymentLinkLabel ||
      "Official JM Maker Customer Payment Link";

    const storePayLinkBoxHtml = storePaymentLink
      ? `<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:10px 12px;margin-bottom:10px;border-radius:8px;background:var(--bg-subtle);border:1px solid var(--border-color);font-size:0.79rem;">
          <div style="min-width:0;flex:1;">
            <strong style="color:var(--text-primary);display:block;">${storePaymentLinkLabel}</strong>
            <a href="${storePaymentLink}" target="_blank" rel="noopener noreferrer" style="color:var(--brand-red);font-weight:600;word-break:break-all;font-size:0.76rem;">${storePaymentLink}</a>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" id="posCopyStorePayLinkBtn" class="btn btn-red btn-sm">Copy Payment Link</button>
            <a href="${storePaymentLink}" target="_blank" rel="noopener noreferrer" class="btn btn-light btn-sm" style="text-decoration:none;">Open &#8599;</a>
          </div>
        </div>`
      : `<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:9px 12px;margin-bottom:10px;border-radius:8px;background:var(--bg-subtle);border:1px dashed var(--border-strong);font-size:0.77rem;">
          <span style="color:var(--text-muted);">No store customer payment link configured yet.</span>
          <button type="button" id="posConfigurePayLinkBtn" class="btn btn-light btn-sm">Set Payment Link &rarr;</button>
        </div>`;

    const orderPaymentHistoryRowsHtml =
      orderPayments.length > 0
        ? orderPayments
            .map(
              (p) => `<tr>
                <td style="white-space:nowrap;"><strong>${p.isoDate}</strong><br/><small style="color:var(--text-muted);">${p.logNo}</small></td>
                <td><span class="module-tag tag-blue">${p.paymentType}</span></td>
                <td><strong>${p.paymentMethod || "Cash"}</strong>${
                p.referenceNumber
                  ? `<br/><small style="color:var(--text-muted);">Ref: <code>${p.referenceNumber}</code></small>`
                  : ""
              }</td>
                <td><strong style="color:var(--green-text);">${formatPeso(
                  p.amountPaid,
                  true
                )}</strong></td>
                <td>${
                  p.balanceRemaining === 0
                    ? `<span style="color:var(--green-text);font-weight:600;">\u20B10.00</span>`
                    : `<strong style="color:var(--brand-red);">${formatPeso(
                        p.balanceRemaining,
                        true
                      )}</strong>`
                }</td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:12px;">No payments recorded for Order #${
            activeOrder?.id || ""
          } yet.</td></tr>`;

    const displayAutoTotal = computed.totalAmount;
    const displayPaid =
      formMode === "create" || !activeOrder ? 0 : activeOrder.amountPaid;
    const displayProjectedBalance = Math.max(0, displayAutoTotal - displayPaid);
    const xxlSurcharge = s.XXL * XXL_SURCHARGE_PER_PIECE;
    const liveFormulaText = `${computed.totalQty} pcs \u00D7 ${formatPeso(
      currentUnitPrice
    )}${
      xxlSurcharge > 0 ? ` + ${s.XXL} XXL+ (${formatPeso(xxlSurcharge)})` : ""
    }${
      computed.discountAmount > 0
        ? ` \u2212 Discount (${formatPeso(computed.discountAmount)})`
        : ""
    } = ${formatPeso(displayAutoTotal, true)}`;

    const rightPanelHtml = activeOrder
      ? `<section class="module-card">
          <div class="module-top">
            <h2>Checkout, Payment Recording &amp; Payment Link</h2>
            <span class="module-tag ${orderPayTagClass}">${orderPaymentStatus}</span>
          </div>

          <div class="spec-body">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <p class="spec-client">Order <strong>#${activeOrder.id} — ${
          activeOrder.clientName
        }</strong></p>
              ${
                activeOrder.jerseyTemplateImage
                  ? `<button type="button" class="proof-inline-chip" data-preview-src="${activeOrder.jerseyTemplateImage}" data-preview-title="Jersey Template — Order #${activeOrder.id}">
                      <img src="${activeOrder.jerseyTemplateImage}" alt="Template" />
                      <span>Jersey Template</span>
                    </button>`
                  : ""
              }
            </div>
            <p class="spec-detail">${activeOrder.sublimationType} &bull; ${
          activeOrder.totalQty
        } pcs (${formatSizeSummary(activeOrder.sizes)})</p>
            <p class="spec-subdetail">${activeOrder.colorway} &bull; ${
          activeOrder.printingOption
        }${
          activeOrder.clientContact
            ? ` &bull; Contact: <strong>${activeOrder.clientContact}</strong>`
            : ""
        }${
          assignedStaffObj
            ? ` &bull; Assigned: <strong>${assignedStaffObj.fullName}</strong>`
            : ""
        }</p>
            ${
              activeOrder.designDetails || activeOrder.orderNotes
                ? `<p class="spec-subdetail" style="padding:7px 9px;border-radius:6px;background:var(--bg-subtle);border:1px solid var(--border-color);">
                    ${
                      activeOrder.designDetails
                        ? `<strong>Design Specs:</strong> ${activeOrder.designDetails}`
                        : ""
                    }${
                    activeOrder.designDetails && activeOrder.orderNotes
                      ? "<br/>"
                      : ""
                  }${
                    activeOrder.orderNotes
                      ? `<strong>Order Notes:</strong> ${activeOrder.orderNotes}`
                      : ""
                  }
                  </p>`
                : ""
            }

            <div class="pos-billing-box">
              <div>
                <span class="billing-caption">Order Total, Paid &amp; Remaining Balance</span>
                <div class="billing-figures">
                  <strong class="total-figure">${formatPeso(
                    activeOrder.totalAmount,
                    true
                  )}</strong>
                  <span class="balance-figure ${
                    balance === 0 ? "paid-clear" : ""
                  }">
                    ${
                      orderPaymentStatus === "Fully Paid"
                        ? "Fully Paid"
                        : `${orderPaymentStatus} • Bal: ${formatPeso(
                            balance,
                            true
                          )}`
                    }
                  </span>
                </div>
                <span style="font-size:0.77rem;color:var(--text-secondary);">Total Paid: <strong>${formatPeso(
                  activeOrder.amountPaid,
                  true
                )}</strong>${
          (activeOrder.discountAmount || 0) > 0
            ? ` &bull; Discount applied: <strong>${formatPeso(
                activeOrder.discountAmount || 0,
                true
              )}</strong>`
            : ""
        }</span>
              </div>
              <button type="button" id="posPrintReceiptBtn" class="btn btn-receipt">
                Print Receipt / Invoice
              </button>
            </div>

            ${storePayLinkBoxHtml}

            ${
              balance > 0 && activeOrder.stage !== "Cancelled"
                ? `<form id="posRecordPaymentForm" novalidate style="padding:11px 12px;border-radius:8px;background:var(--bg-subtle);border:1px solid var(--border-color);margin-bottom:8px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                      <strong style="font-size:0.82rem;color:var(--text-primary);">Record Manual Payment (Downpayment / Partial / Full)</strong>
                      <span style="font-size:0.73rem;color:var(--brand-red);font-weight:700;">Max: ${formatPeso(
                        balance,
                        true
                      )}</span>
                    </div>
                    <div class="form-grid-3">
                      <div class="field">
                        <label for="posPayAmountInput">Amount Received (\u20B1) *</label>
                        <input type="number" id="posPayAmountInput" min="1" max="${balance}" step="0.01" value="${balance}" required />
                      </div>
                      <div class="field">
                        <label for="posPayMethodSelect">Payment Method</label>
                        <select id="posPayMethodSelect">
                          <option value="Cash">Cash</option>
                          <option value="GCash">GCash (Ref # Required)</option>
                          <option value="Bank Transfer">Bank Transfer</option>
                          <option value="Maya">Maya</option>
                        </select>
                      </div>
                      <div class="field">
                        <label for="posPayDateInput">Payment Date</label>
                        <input type="date" id="posPayDateInput" value="${getTodayIsoDate()}" />
                      </div>
                    </div>
                    <div class="form-grid-2">
                      <div class="field">
                        <label for="posPayRefInput">GCash / Payment Reference Number</label>
                        <input type="text" id="posPayRefInput" placeholder="Required for GCash (e.g., 902184756123)" />
                      </div>
                      <div class="field">
                        <label for="posPayRemarksInput">Payment Notes (Optional)</label>
                        <input type="text" id="posPayRemarksInput" placeholder="e.g., 50% downpayment or 2nd installment" />
                      </div>
                    </div>
                    <div class="module-footer-actions">
                      <button type="submit" class="btn btn-red btn-sm">+ Record Payment</button>
                    </div>
                  </form>`
                : ""
            }

            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:10px 12px;margin-bottom:8px;border-radius:8px;background:var(--bg-card);border:1px solid ${
              pendingProofForOrder
                ? "var(--brand-red-border)"
                : "var(--border-color)"
            };font-size:0.79rem;">
              <div style="display:flex;flex-direction:column;gap:2px;">
                <strong style="color:var(--text-primary);">Buyer Proof Upload Link</strong>
                <span style="color:var(--text-muted);font-size:0.75rem;">
                  ${
                    pendingProofForOrder
                      ? `<span style="color:var(--brand-red);font-weight:700;">Pending Proof ${pendingProofForOrder.submissionCode}</span> (Ref: ${pendingProofForOrder.referenceNumber}) awaiting approval`
                      : activeOrderLink
                      ? `Active direct link ready for <strong>${
                          activeOrder.clientName
                        }</strong> (${formatPeso(
                          activeOrderLink.expectedAmount,
                          true
                        )})`
                      : balance > 0
                      ? `Generate a unique upload link so <strong>${activeOrder.clientName}</strong> can send their receipt screenshot`
                      : "Order is fully paid — view proof records in Payment Proofs"
                  }
                </span>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${
                  pendingProofForOrder
                    ? `<button type="button" id="posGoPaymentProofsBtn" class="btn btn-red btn-sm">Review &amp; Approve &rarr;</button>`
                    : activeOrderLink
                    ? `<button type="button" id="posQuickCopyLinkBtn" data-copy-order-token="${activeOrderLink.token}" class="btn btn-red btn-sm">Copy Upload Link</button>
                       <button type="button" id="posGoPaymentProofsBtn" class="btn btn-light btn-sm">Payment Proofs &rarr;</button>`
                    : balance > 0
                    ? `<button type="button" id="posQuickGenerateLinkBtn" class="btn btn-red btn-sm">+ Send Upload Link</button>
                       <button type="button" id="posGoPaymentProofsBtn" class="btn btn-light btn-sm">Payment Proofs &rarr;</button>`
                    : `<button type="button" id="posGoPaymentProofsBtn" class="btn btn-light btn-sm">Payment Proofs &rarr;</button>`
                }
              </div>
            </div>

            <div>
              <span class="matrix-title" style="margin-bottom:5px;">Order Payment History (${
                orderPayments.length
              } Payment${orderPayments.length === 1 ? "" : "s"})</span>
              <div class="table-scroll">
                <table class="clean-table">
                  <thead>
                    <tr>
                      <th>Date / Txn</th>
                      <th>Type</th>
                      <th>Method &amp; Ref #</th>
                      <th>Amount</th>
                      <th>Balance</th>
                    </tr>
                  </thead>
                  <tbody>${orderPaymentHistoryRowsHtml}</tbody>
                </table>
              </div>
            </div>

            <div class="module-footer-actions">
              <button type="button" class="btn btn-light btn-sm" id="posOpenFulfillmentBtn">
                Open Order Fulfillment &rarr;
              </button>
              <button type="button" class="btn btn-light btn-sm" id="posOpenLogbookBtn">
                Sales History &rarr;
              </button>
            </div>
          </div>
        </section>`
      : `<section class="module-card">
          <div class="module-top">
            <h2>Checkout &amp; Order Summary</h2>
            <span class="module-tag tag-blue">No Active Order</span>
          </div>
          <div class="empty-state-panel">
            <p class="empty-state-title">No custom order selected yet</p>
            <p class="empty-state-desc">
              Fill out the form on the left with customer details and jersey sizes, then click <strong>Place Custom Order</strong>. Once created, you can print the invoice, send a buyer payment verification link, and track fulfillment.
            </p>
          </div>
        </section>`;

    container.innerHTML = `
      <div class="page-toolbar">
        <div class="toolbar-group">
          <label for="posOrderPicker">Active Order:</label>
          <select id="posOrderPicker" class="toolbar-select" ${
            ctx.state.orders.length === 0 ? "disabled" : ""
          }>${orderOptions}</select>
        </div>
        <div class="toolbar-group">
          ${
            activeOrder
              ? `<button type="button" id="posSwitchEditBtn" class="btn ${
                  formMode === "edit" ? "btn-red" : "btn-light"
                } btn-sm">
                  Edit Order #${activeOrder.id}
                </button>`
              : ""
          }
          <button type="button" id="posSwitchCreateBtn" class="btn ${
            formMode === "create" ? "btn-red" : "btn-light"
          } btn-sm">
            + New Custom Order
          </button>
        </div>
      </div>

      <div class="control-grid">
        <section class="module-card">
          <div class="module-top">
            <h2>${
              formMode === "create" || !activeOrder
                ? "Create Custom Jersey Order"
                : `Customize Order #${activeOrder.id}`
            }</h2>
            <span class="module-tag tag-red">${
              formMode === "create" || !activeOrder
                ? "New Order"
                : activeOrder.clientName
            }</span>
          </div>

          <form id="posSpecsEditorForm" novalidate>
            ${
              (ctx.state.customers || []).length > 0
                ? `<div class="field">
                    <label for="posCustomerPicker">Select Existing Customer (Optional — auto-fills name &amp; contact)</label>
                    <select id="posCustomerPicker">
                      <option value="">— Type New / Unlisted Customer Below —</option>
                      ${customerPickerOptions}
                    </select>
                  </div>`
                : ""
            }
            <div class="form-grid-2">
              <div class="field">
                <label for="posClientInput">Customer / Team Name *</label>
                <input type="text" id="posClientInput" value="${
                  formMode === "create" || !activeOrder
                    ? ""
                    : activeOrder.clientName
                }" placeholder="Enter customer or team name" required />
              </div>
              <div class="field">
                <label for="posClientContactInput">Customer Contact (Phone / Messenger)</label>
                <input type="text" id="posClientContactInput" value="${
                  formMode === "create" || !activeOrder
                    ? ""
                    : activeOrder.clientContact || ""
                }" placeholder="e.g., 0917-123-4567 or FB Name" />
              </div>
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label for="posSublimationSelect">Apparel Package</label>
                <select id="posSublimationSelect">${subOptions}</select>
              </div>
              <div class="field">
                <label for="posAssignedStaffSelect">Assigned Staff (Optional)</label>
                <select id="posAssignedStaffSelect">
                  <option value="">— Owner / Unassigned —</option>
                  ${staffAssignOptions}
                </select>
              </div>
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label for="posColorwayInput">Colorway / Colors</label>
                <input type="text" id="posColorwayInput" value="${
                  formMode === "create" || !activeOrder
                    ? ""
                    : activeOrder.colorway
                }" placeholder="e.g., Red / Black / Gold" />
              </div>
              <div class="field">
                <label for="posPrintingInput">Printing Method &amp; Preferences</label>
                <input type="text" id="posPrintingInput" value="${
                  formMode === "create" || !activeOrder
                    ? ""
                    : activeOrder.printingOption
                }" placeholder="e.g., Full Sublimation + Player Name &amp; Number" />
              </div>
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label for="posDesignDetailsInput">Design Details &amp; Specifications</label>
                <input type="text" id="posDesignDetailsInput" value="${
                  formMode === "create" || !activeOrder
                    ? ""
                    : activeOrder.designDetails || ""
                }" placeholder="e.g., V-neck collar, chest crest, back sponsor logo" />
              </div>
              <div class="field">
                <label for="posOrderNotesInput">Order Notes / Requested Changes</label>
                <input type="text" id="posOrderNotesInput" value="${
                  formMode === "create" || !activeOrder
                    ? ""
                    : activeOrder.orderNotes || ""
                }" placeholder="e.g., Rush pickup Friday, jersey #7 captain badge" />
              </div>
            </div>

            <input type="file" id="posTemplateFileInput" accept="image/*" hidden />
            <div class="upload-box">
              <div class="upload-box-info">
                ${
                  currentTemplateImg
                    ? `<img src="${currentTemplateImg}" alt="Jersey Template" class="upload-thumb" data-preview-src="${currentTemplateImg}" data-preview-title="Jersey Design Template — ${
                        formMode === "create" || !activeOrder
                          ? "New Order"
                          : `Order #${activeOrder.id}`
                      }" />`
                    : `<div class="upload-placeholder-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M20.38 3.46L16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"></path>
                        </svg>
                      </div>`
                }
                <div class="upload-meta">
                  <span class="upload-title">Jersey Design Template</span>
                  <span class="upload-sub">${
                    currentTemplateImg
                      ? currentTemplateName || "Jersey template attached"
                      : "Upload client's jersey layout or mockup image"
                  }</span>
                </div>
              </div>
              <div class="upload-actions">
                ${
                  currentTemplateImg
                    ? `<button type="button" class="btn btn-light btn-sm" data-preview-src="${currentTemplateImg}" data-preview-title="Jersey Design Template">View</button>
                       <button type="button" class="btn btn-light btn-sm" id="posTriggerTemplateBtn">Replace</button>
                       <button type="button" class="btn btn-danger-outline btn-sm" id="posRemoveTemplateBtn">Remove</button>`
                    : `<button type="button" class="btn btn-light btn-sm" id="posTriggerTemplateBtn">+ Upload Template</button>`
                }
              </div>
            </div>

            <div class="size-matrix-box">
              <span class="matrix-title">Size Breakdown (XS – XXL+)</span>
              <div class="size-grid">
                <div class="field"><label>XS</label><input type="number" id="pSizeXS" min="0" value="${s.XS}" /></div>
                <div class="field"><label>S</label><input type="number" id="pSizeS" min="0" value="${s.S}" /></div>
                <div class="field"><label>M</label><input type="number" id="pSizeM" min="0" value="${s.M}" /></div>
                <div class="field"><label>L</label><input type="number" id="pSizeL" min="0" value="${s.L}" /></div>
                <div class="field"><label>XL</label><input type="number" id="pSizeXL" min="0" value="${s.XL}" /></div>
                <div class="field"><label>XXL+ (+\u20B150)</label><input type="number" id="pSizeXXL" min="0" value="${s.XXL}" /></div>
              </div>
            </div>

            <div class="form-grid-3">
              <div class="field">
                <label for="posDiscountInput">Discount (\u20B1)</label>
                <input type="number" id="posDiscountInput" min="0" step="10" value="${currentDiscount}" placeholder="0" />
              </div>
              <div class="field">
                <label for="posAutoTotalInput">Net Order Total (\u20B1)</label>
                <input type="number" id="posAutoTotalInput" value="${displayAutoTotal}" readonly style="font-weight:700;color:var(--brand-red);" />
              </div>
              <div class="field">
                <label for="posInitialPaidInput">${
                  formMode === "create" || !activeOrder
                    ? "Initial Payment / Downpayment (\u20B1)"
                    : "Total Paid So Far (\u20B1)"
                }</label>
                <input type="number" id="posInitialPaidInput" min="0" value="${displayPaid}" ${
      formMode === "edit" && activeOrder ? "readonly" : ""
    } />
              </div>
            </div>

            ${
              formMode === "create" || !activeOrder
                ? `<div class="form-grid-2">
                    <div class="field">
                      <label for="posInitPayMethodSelect">Initial Payment Method</label>
                      <select id="posInitPayMethodSelect">
                        <option value="Cash">Cash</option>
                        <option value="GCash">GCash (Ref # Required if &gt; \u20B10)</option>
                        <option value="Bank Transfer">Bank Transfer</option>
                        <option value="Maya">Maya</option>
                      </select>
                    </div>
                    <div class="field">
                      <label for="posInitPayRefInput">Initial Payment Reference # (GCash/Bank)</label>
                      <input type="text" id="posInitPayRefInput" placeholder="Enter GCash/bank ref if paying now" />
                    </div>
                  </div>`
                : ""
            }

            <div
              id="posLiveCalcSummary"
              style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:9px 12px;margin-bottom:12px;border-radius:8px;background:var(--bg-subtle);border:1px solid var(--border-color);font-size:0.79rem;"
            >
              <span>
                <strong>Auto-Calculation:</strong>
                <span id="posLiveFormulaText" style="color:var(--text-secondary);">${liveFormulaText}</span>
              </span>
              <span id="posLiveBalanceText" style="font-weight:700;color:${
                displayAutoTotal > 0 && displayProjectedBalance === 0
                  ? "var(--green-text)"
                  : "var(--brand-red)"
              };">
                ${
                  displayAutoTotal === 0
                    ? "Enter sizes to calculate"
                    : displayProjectedBalance === 0
                    ? "Paid in Full"
                    : `Remaining Balance: ${formatPeso(
                        displayProjectedBalance,
                        true
                      )}`
                }
              </span>
            </div>

            <div class="module-footer-actions">
              <button type="submit" class="btn btn-red">
                ${
                  formMode === "create" || !activeOrder
                    ? "Place Custom Order"
                    : "Save Order Changes"
                }
              </button>
            </div>
          </form>
        </section>

        ${rightPanelHtml}
      </div>
    `;
  }

  function readSizeInputs(): SizeBreakdown {
    const num = (id: string) =>
      Math.max(
        0,
        Number(
          (document.getElementById(id) as HTMLInputElement | null)?.value
        ) || 0
      );
    return {
      XS: num("pSizeXS"),
      S: num("pSizeS"),
      M: num("pSizeM"),
      L: num("pSizeL"),
      XL: num("pSizeXL"),
      XXL: num("pSizeXXL"),
    };
  }

  function updateLiveOrderComputation(): void {
    const subSelect = document.getElementById(
      "posSublimationSelect"
    ) as HTMLSelectElement | null;
    const discountInput = document.getElementById(
      "posDiscountInput"
    ) as HTMLInputElement | null;
    const totalInput = document.getElementById(
      "posAutoTotalInput"
    ) as HTMLInputElement | null;
    const paidInput = document.getElementById(
      "posInitialPaidInput"
    ) as HTMLInputElement | null;
    const formulaEl = document.getElementById("posLiveFormulaText");
    const balanceEl = document.getElementById("posLiveBalanceText");
    if (!subSelect || !totalInput) return;

    const sizes = readSizeInputs();
    const unitPrice = SUBLIMATION_PRICES[subSelect.value] || 800;
    const rawDiscount = Math.max(0, Number(discountInput?.value) || 0);
    const { totalQty, discountAmount, totalAmount } = computeOrderTotals(
      sizes,
      unitPrice,
      rawDiscount
    );
    totalInput.value = String(totalAmount);

    const paid = Math.max(0, Number(paidInput?.value) || 0);
    const projectedBalance = Math.max(0, totalAmount - paid);
    const xxlExtra = sizes.XXL * XXL_SURCHARGE_PER_PIECE;

    if (formulaEl) {
      formulaEl.textContent = `${totalQty} pcs \u00D7 ${formatPeso(
        unitPrice
      )}${
        xxlExtra > 0 ? ` + ${sizes.XXL} XXL+ (${formatPeso(xxlExtra)})` : ""
      }${
        discountAmount > 0
          ? ` \u2212 Discount (${formatPeso(discountAmount)})`
          : ""
      } = ${formatPeso(totalAmount, true)}`;
    }
    if (balanceEl) {
      if (totalAmount === 0) {
        balanceEl.textContent = "Enter sizes to calculate";
        balanceEl.style.color = "var(--text-muted)";
      } else {
        balanceEl.textContent =
          projectedBalance === 0
            ? "Paid in Full"
            : `Remaining Balance: ${formatPeso(projectedBalance, true)}`;
        balanceEl.style.color =
          projectedBalance === 0 ? "var(--green-text)" : "var(--brand-red)";
      }
    }
  }

  container?.addEventListener("input", (e) => {
    const target = e.target as HTMLElement;
    if (LIVE_CALC_INPUT_IDS.has(target.id)) {
      updateLiveOrderComputation();
    }
  });

  container?.addEventListener("change", async (e) => {
    const target = e.target as HTMLElement;
    if (LIVE_CALC_INPUT_IDS.has(target.id)) {
      updateLiveOrderComputation();
      return;
    }

    if (target.id === "posCustomerPicker") {
      const custId = (target as HTMLSelectElement).value;
      const found = (ctx.state.customers || []).find((c) => c.id === custId);
      if (found) {
        const nameInput = document.getElementById(
          "posClientInput"
        ) as HTMLInputElement | null;
        const contactInput = document.getElementById(
          "posClientContactInput"
        ) as HTMLInputElement | null;
        if (nameInput) nameInput.value = found.fullName;
        if (contactInput && found.contactNumber) {
          contactInput.value = found.contactNumber;
        }
      }
      return;
    }

    if (target.id === "posOrderPicker") {
      ctx.state.selectedOrderId = (target as HTMLSelectElement).value;
      formMode = "edit";
      ctx.refreshAll();
      return;
    }

    if (target.id === "posTemplateFileInput") {
      const file = (target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const compressed = await compressImageFile(file, 900, 0.8);
        const order = getSelectedOrder(ctx.state);
        if (formMode === "create" || !order) {
          draftNewTemplateImg = compressed;
          draftNewTemplateName = file.name;
          render();
          ctx.showToast(`Attached jersey template "${file.name}".`);
        } else {
          order.jerseyTemplateImage = compressed;
          order.jerseyTemplateName = file.name;
          appendAuditLog(
            ctx.state,
            "Orders",
            `Uploaded jersey design template "${file.name}" for Order #${order.id}.`
          );
          ctx.refreshAll();
          ctx.showToast(
            `Uploaded jersey template for Order #${order.id} (${order.clientName}).`
          );
        }
      } catch (err) {
        logError("PosSpecsModule", "Failed to compress jersey template image.", err);
        ctx.showToast("Could not process image file. Please try another photo.");
      }
    }
  });

  container?.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;

    if (handleImagePreviewClick(target, ctx.openImagePreview)) return;

    if (target.id === "posTriggerTemplateBtn") {
      (
        document.getElementById("posTemplateFileInput") as HTMLInputElement | null
      )?.click();
      return;
    }

    if (target.id === "posRemoveTemplateBtn") {
      const order = getSelectedOrder(ctx.state);
      if (formMode === "create" || !order) {
        draftNewTemplateImg = undefined;
        draftNewTemplateName = undefined;
        render();
      } else {
        order.jerseyTemplateImage = undefined;
        order.jerseyTemplateName = undefined;
        ctx.refreshAll();
        ctx.showToast(`Removed jersey template from Order #${order.id}.`);
      }
      return;
    }

    if (target.id === "posCopyStorePayLinkBtn") {
      const url = (ctx.state.storePaymentLink || "").trim();
      if (url) {
        await copyToClipboard(url);
        ctx.showToast("Store customer payment link copied to clipboard!");
      }
      return;
    }

    if (target.id === "posConfigurePayLinkBtn") {
      ctx.navigateTo("payment-proofs", getSelectedOrder(ctx.state)?.id);
      return;
    }

    if (target.id === "posGoPaymentProofsBtn") {
      ctx.navigateTo("payment-proofs", getSelectedOrder(ctx.state)?.id);
      return;
    }

    if (target.id === "posOpenFulfillmentBtn") {
      ctx.navigateTo("workflow", getSelectedOrder(ctx.state)?.id);
      return;
    }

    if (target.id === "posQuickGenerateLinkBtn") {
      const order = getSelectedOrder(ctx.state);
      if (!order) return;
      const remaining = Math.max(0, order.totalAmount - order.amountPaid);
      const res = paymentAdapter.createVerificationLink(
        ctx.state,
        getOwnerSession(),
        {
          orderId: order.id,
          buyerName: order.clientName,
          expectedAmount: remaining > 0 ? remaining : order.totalAmount,
          expiresInDays: 7,
        }
      );
      if (!res.success || !res.data) {
        ctx.showToast(res.error || "Could not generate payment link.");
        return;
      }
      const shareUrl = paymentAdapter.buildVerificationUrl(res.data.token);
      await copyToClipboard(shareUrl);
      ctx.refreshAll();
      ctx.showToast(
        `Generated & copied buyer payment link for Order #${order.id} (${order.clientName})!`
      );
      return;
    }

    const quickCopyBtn = target.closest(
      "[data-copy-order-token]"
    ) as HTMLElement | null;
    if (quickCopyBtn) {
      const token = quickCopyBtn.getAttribute("data-copy-order-token") || "";
      if (token) {
        await copyToClipboard(paymentAdapter.buildVerificationUrl(token));
        ctx.showToast("Buyer payment verification link copied to clipboard!");
      }
      return;
    }

    if (target.id === "posSwitchEditBtn") {
      if (getSelectedOrder(ctx.state)) {
        formMode = "edit";
        render();
      }
    } else if (target.id === "posSwitchCreateBtn") {
      formMode = "create";
      render();
    } else if (target.id === "posOpenLogbookBtn") {
      ctx.navigateTo("sales-logbook");
    } else if (target.id === "posPrintReceiptBtn") {
      const order = getSelectedOrder(ctx.state);
      if (!order) return;
      const bal = Math.max(0, order.totalAmount - order.amountPaid);
      const disc = Math.max(0, Number(order.discountAmount) || 0);
      const grossSubtotal = order.totalAmount + disc;
      appendAuditLog(
        ctx.state,
        "Checkout",
        `Printed order invoice for Order #${order.id} (${order.clientName}).`,
        { actionType: "payment", relatedOrderId: order.id }
      );
      ctx.refreshAll();
      ctx.printHtml(`
        <div class="print-box">
          <div class="print-header">
            <h2>JM MAKER SPORTSWEAR</h2>
            <p>Official Order Invoice &amp; Payment Receipt</p>
          </div>
          <p><strong>Order ID:</strong> #${order.id}</p>
          <p><strong>Customer:</strong> ${order.clientName}</p>
          ${
            order.clientContact
              ? `<p><strong>Contact Info:</strong> ${order.clientContact}</p>`
              : ""
          }
          <p><strong>Date Issued:</strong> ${new Date().toLocaleString()}</p>
          <table class="print-table">
            <thead>
              <tr><th>Item &amp; Customization</th><th>Sizes</th><th>Qty</th><th>Subtotal</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>${order.sublimationType}<br/><small>${order.colorway} &bull; ${
        order.printingOption
      }</small></td>
                <td>${formatSizeSummary(order.sizes)}</td>
                <td>${order.totalQty} pcs</td>
                <td>${formatPeso(grossSubtotal, true)}</td>
              </tr>
            </tbody>
          </table>
          ${
            disc > 0
              ? `<p><strong>Discount Applied:</strong> &minus;${formatPeso(
                  disc,
                  true
                )}</p>`
              : ""
          }
          <p><strong>Net Order Total:</strong> ${formatPeso(
            order.totalAmount,
            true
          )}</p>
          <p><strong>Amount Paid:</strong> ${formatPeso(
            order.amountPaid,
            true
          )}</p>
          <p><strong>Balance Due:</strong> ${formatPeso(bal, true)}</p>
          <p><strong>Payment Status:</strong> ${computeOrderPaymentStatus(
            order.totalAmount,
            order.amountPaid
          )}</p>
          ${
            ctx.state.storePaymentLink
              ? `<p style="margin-top:8px;"><strong>Customer Payment Link:</strong> ${ctx.state.storePaymentLink}</p>`
              : ""
          }
        </div>
      `);
    }
  });

  container?.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement;

    if (form.id === "posRecordPaymentForm") {
      e.preventDefault();
      const activeOrder = getSelectedOrder(ctx.state);
      if (!activeOrder) return;

      const amount = Number(
        (document.getElementById("posPayAmountInput") as HTMLInputElement)
          ?.value || 0
      );
      const paymentMethod = (
        (document.getElementById("posPayMethodSelect") as HTMLSelectElement)
          ?.value || "Cash"
      ) as PaymentMethod;
      const paymentDate =
        (document.getElementById("posPayDateInput") as HTMLInputElement)
          ?.value || getTodayIsoDate();
      const referenceNumber =
        (document.getElementById("posPayRefInput") as HTMLInputElement)
          ?.value || "";
      const remarks =
        (document.getElementById("posPayRemarksInput") as HTMLInputElement)
          ?.value || "";

      const res = recordManualOrderPayment(ctx.state, {
        orderId: activeOrder.id,
        amount,
        paymentMethod,
        referenceNumber,
        paymentDate,
        remarks,
      });

      if (!res.success || !res.entry) {
        ctx.showToast(res.error || "Could not record payment.");
        return;
      }

      ctx.refreshAll();
      ctx.showToast(
        `Recorded ${res.entry.paymentType} of ${formatPeso(
          amount,
          true
        )} via ${paymentMethod} — Status: ${res.paymentStatus}.`
      );
      return;
    }

    if (form.id !== "posSpecsEditorForm") return;
    e.preventDefault();

    const selectedCustomerId =
      (document.getElementById("posCustomerPicker") as HTMLSelectElement | null)
        ?.value || undefined;
    const clientName = (
      document.getElementById("posClientInput") as HTMLInputElement
    ).value.trim();
    const clientContact = (
      (document.getElementById("posClientContactInput") as HTMLInputElement | null)
        ?.value || ""
    ).trim();
    const sublimationType = (
      document.getElementById("posSublimationSelect") as HTMLSelectElement
    ).value;
    const assignedStaffId =
      (document.getElementById("posAssignedStaffSelect") as HTMLSelectElement | null)
        ?.value || undefined;
    const colorway =
      (
        document.getElementById("posColorwayInput") as HTMLInputElement
      ).value.trim() || "Standard Colorway";
    const printingOption =
      (
        document.getElementById("posPrintingInput") as HTMLInputElement
      ).value.trim() || "Full Sublimation";
    const designDetails = (
      (document.getElementById("posDesignDetailsInput") as HTMLInputElement | null)
        ?.value || ""
    ).trim();
    const orderNotes = (
      (document.getElementById("posOrderNotesInput") as HTMLInputElement | null)
        ?.value || ""
    ).trim();
    const rawDiscount = Math.max(
      0,
      Number(
        (document.getElementById("posDiscountInput") as HTMLInputElement | null)
          ?.value
      ) || 0
    );
    const sizes = readSizeInputs();
    const unitPrice = SUBLIMATION_PRICES[sublimationType] || 800;
    const computed = computeOrderTotals(sizes, unitPrice, rawDiscount);

    if (!clientName || computed.totalQty <= 0) {
      ctx.showToast(
        "Please enter a Customer / Team Name and at least 1 jersey size."
      );
      return;
    }

    const linkedCustomer = findOrCreateCustomer(ctx.state, {
      customerId: selectedCustomerId,
      fullName: clientName,
      contactNumber: clientContact,
    });

    const activeOrder = getSelectedOrder(ctx.state);
    if (formMode === "create" || !activeOrder) {
      const nextId = generateNextFourDigitOrderId(ctx.state);
      const rawDeposit = Math.max(
        0,
        Number(
          (
            document.getElementById("posInitialPaidInput") as HTMLInputElement
          )?.value
        ) || 0
      );
      if (rawDeposit > computed.totalAmount) {
        ctx.showToast(
          `Initial payment (${formatPeso(
            rawDeposit,
            true
          )}) cannot exceed Net Order Total (${formatPeso(
            computed.totalAmount,
            true
          )}).`
        );
        return;
      }

      const initPayMethod = (
        (
          document.getElementById(
            "posInitPayMethodSelect"
          ) as HTMLSelectElement | null
        )?.value || "Cash"
      ) as PaymentMethod;
      const initPayRef = normalizePaymentRef(
        (
          document.getElementById(
            "posInitPayRefInput"
          ) as HTMLInputElement | null
        )?.value || ""
      );

      if (rawDeposit > 0 && initPayMethod === "GCash" && initPayRef.length < 4) {
        ctx.showToast(
          "Please enter the customer's GCash reference number (min. 4 characters) for a GCash deposit."
        );
        return;
      }
      if (rawDeposit > 0 && initPayRef && hasDuplicatePaymentReference(ctx.state, initPayRef)) {
        ctx.showToast(
          `Duplicate payment reference number "${initPayRef}" has already been recorded.`
        );
        return;
      }

      const downpayment = Math.min(computed.totalAmount, rawDeposit);
      const newOrder: CustomOrder = {
        id: nextId,
        customerId: linkedCustomer?.id,
        clientName,
        clientContact,
        sublimationType,
        designDetails,
        colorway,
        printingOption,
        orderNotes,
        unitPrice,
        sizes,
        totalQty: computed.totalQty,
        discountAmount: computed.discountAmount,
        totalAmount: computed.totalAmount,
        amountPaid: downpayment,
        stage: "Order Received",
        specsVerified: false,
        fulfillmentChecklist: createEmptyFulfillmentChecklist(),
        assignedStaffId,
        createdAt: getTodayIsoDate(),
        jerseyTemplateImage: draftNewTemplateImg,
        jerseyTemplateName: draftNewTemplateName,
      };
      ctx.state.orders.unshift(newOrder);
      ctx.state.selectedOrderId = newOrder.id;
      draftNewTemplateImg = undefined;
      draftNewTemplateName = undefined;

      if (downpayment > 0) {
        const bal = Math.max(0, newOrder.totalAmount - downpayment);
        appendLogbookEntry(ctx.state, {
          orderId: `#${newOrder.id}`,
          customerId: linkedCustomer?.id,
          clientName: newOrder.clientName,
          particulars: `${newOrder.sublimationType} (${formatSizeSummary(
            newOrder.sizes
          )})`,
          qty: newOrder.totalQty,
          unitPrice: newOrder.unitPrice,
          paymentType: bal === 0 ? "Full Payment" : "Downpayment",
          paymentMethod: initPayMethod,
          referenceNumber: initPayRef || undefined,
          amountPaid: downpayment,
          balanceRemaining: bal,
          remarks:
            computed.discountAmount > 0
              ? `Initial ${initPayMethod} deposit (Discount: ${formatPeso(
                  computed.discountAmount
                )})`
              : `Initial ${initPayMethod} deposit on order creation`,
        });
      }

      pushNotification(ctx.state, {
        title: `New Order Placed — Order #${newOrder.id}`,
        message: `${newOrder.clientName} (${newOrder.totalQty} pcs) is ready for Step 1: Order Received.`,
        category: "Orders & Payments",
        severity: "info",
        targetPage: "workflow",
        linkedOrderId: newOrder.id,
      });

      appendAuditLog(
        ctx.state,
        "Orders",
        `Created Order #${newOrder.id} (${newOrder.clientName}) — ${
          newOrder.totalQty
        } pcs, Net Total: ${formatPeso(newOrder.totalAmount, true)}${
          computed.discountAmount > 0
            ? ` (Discount: ${formatPeso(computed.discountAmount)})`
            : ""
        }.`,
        {
          actionType: "order_update",
          relatedOrderId: newOrder.id,
          staffMemberId: assignedStaffId,
          recordAffected: `Order #${newOrder.id}`,
          updatedValue: `${newOrder.totalQty} pcs | Total ${formatPeso(
            newOrder.totalAmount,
            true
          )} | ${computeOrderPaymentStatus(
            newOrder.totalAmount,
            newOrder.amountPaid
          )}`,
        }
      );
      formMode = "edit";
      ctx.refreshAll();
      ctx.showToast(
        `Order #${newOrder.id} (${newOrder.clientName}) placed successfully.`
      );
    } else {
      if (computed.totalAmount < activeOrder.amountPaid) {
        ctx.showToast(
          `Cannot lower Order Total (${formatPeso(
            computed.totalAmount,
            true
          )}) below Amount Already Paid (${formatPeso(
            activeOrder.amountPaid,
            true
          )}).`
        );
        return;
      }

      const prevSnapshot = `${activeOrder.totalQty} pcs (${formatSizeSummary(
        activeOrder.sizes
      )}) | ${activeOrder.colorway} | Total ${formatPeso(
        activeOrder.totalAmount,
        true
      )}`;

      activeOrder.customerId = linkedCustomer?.id || activeOrder.customerId;
      activeOrder.clientName = clientName;
      activeOrder.clientContact = clientContact;
      activeOrder.sublimationType = sublimationType;
      activeOrder.designDetails = designDetails;
      activeOrder.colorway = colorway;
      activeOrder.printingOption = printingOption;
      activeOrder.orderNotes = orderNotes;
      activeOrder.unitPrice = unitPrice;
      activeOrder.sizes = sizes;
      activeOrder.totalQty = computed.totalQty;
      activeOrder.discountAmount = computed.discountAmount;
      activeOrder.totalAmount = computed.totalAmount;
      activeOrder.assignedStaffId = assignedStaffId;

      const newBal = Math.max(
        0,
        activeOrder.totalAmount - activeOrder.amountPaid
      );
      (ctx.state.paymentVerificationLinks || []).forEach((lnk) => {
        if (lnk.orderId === activeOrder.id && lnk.status === "Active") {
          lnk.buyerName = activeOrder.clientName;
          lnk.orderLabel = `Order #${activeOrder.id} — ${activeOrder.clientName}`;
          lnk.expectedAmount = newBal > 0 ? newBal : activeOrder.totalAmount;
        }
      });

      syncCustomOrderInventory(ctx.state, activeOrder);
      appendAuditLog(
        ctx.state,
        "Orders",
        `Updated customization details for Order #${activeOrder.id} (${
          activeOrder.clientName
        }) — Net Total: ${formatPeso(activeOrder.totalAmount, true)}${
          computed.discountAmount > 0
            ? ` (Discount: ${formatPeso(computed.discountAmount)})`
            : ""
        }.`,
        {
          actionType: "order_update",
          relatedOrderId: activeOrder.id,
          staffMemberId: assignedStaffId,
          recordAffected: `Order #${activeOrder.id}`,
          previousValue: prevSnapshot,
          updatedValue: `${activeOrder.totalQty} pcs (${formatSizeSummary(
            activeOrder.sizes
          )}) | ${activeOrder.colorway} | Total ${formatPeso(
            activeOrder.totalAmount,
            true
          )}`,
        }
      );
      ctx.refreshAll();
      ctx.showToast(
        `Saved changes for Order #${activeOrder.id} (${formatPeso(
          activeOrder.totalAmount,
          true
        )}).`
      );
    }
  });

  return { render };
}
