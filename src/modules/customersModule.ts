// ============================================================================
// JM MAKER SPORTSWEAR — CUSTOMER MANAGEMENT MODULE
// Fulfills Thesis Customer Management & Interview Q2-Q4, Q10:
//   - Register, edit, and search customer profiles (name, contact, team/org)
//   - View each customer's previous custom orders & current fulfillment status
//   - View each customer's complete payment & transaction history
// ============================================================================

import {
  appendAuditLog,
  generateNextCustomerCode,
} from "../store/systemStore";
import type { CustomerRecord } from "../types/system.types";
import { computeOrderPaymentStatus } from "../utils/calculations";
import { restoreInputFocus } from "../utils/dom";
import {
  formatPeso,
  formatSizeSummary,
  formatStageEcommerce,
  formatTimeNow,
} from "../utils/formatters";
import type { ModuleContext } from "./moduleTypes";

export function initCustomersModule(ctx: ModuleContext): { render: () => void } {
  const container = document.getElementById("customersPageContent");
  let searchQuery = "";
  let selectedCustomerId = "";
  let editingCustomerId: string | null = null;

  function getCustomerOrders(customer: CustomerRecord) {
    const cleanName = customer.fullName.trim().toLowerCase();
    return (ctx.state.orders || []).filter(
      (o) =>
        o.customerId === customer.id ||
        o.clientName.trim().toLowerCase() === cleanName
    );
  }

  function getCustomerTransactions(customer: CustomerRecord) {
    const cleanName = customer.fullName.trim().toLowerCase();
    return (ctx.state.salesLogbook || []).filter(
      (e) =>
        e.customerId === customer.id ||
        e.clientName.trim().toLowerCase() === cleanName
    );
  }

  function render(): void {
    if (!container) return;

    const customers = ctx.state.customers || [];
    if (
      selectedCustomerId &&
      !customers.some((c) => c.id === selectedCustomerId)
    ) {
      selectedCustomerId = customers[0]?.id || "";
    }
    if (!selectedCustomerId && customers.length > 0) {
      selectedCustomerId = customers[0].id;
    }

    const q = searchQuery.trim().toLowerCase();
    const filteredCustomers = customers.filter((c) => {
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        (c.contactNumber || "").toLowerCase().includes(q) ||
        (c.organization || "").toLowerCase().includes(q) ||
        (c.email || "").toLowerCase().includes(q)
      );
    });

    const editTarget = editingCustomerId
      ? customers.find((c) => c.id === editingCustomerId) || null
      : null;

    const selectedCustomer =
      customers.find((c) => c.id === selectedCustomerId) || null;

    const totalCustomers = customers.length;
    const totalLinkedOrders = customers.reduce(
      (sum, c) => sum + getCustomerOrders(c).length,
      0
    );
    const totalCustomerPaid = customers.reduce(
      (sum, c) =>
        sum +
        getCustomerTransactions(c).reduce(
          (s, t) => s + (Number(t.amountPaid) || 0),
          0
        ),
      0
    );
    const totalCustomerBalances = customers.reduce(
      (sum, c) =>
        sum +
        getCustomerOrders(c)
          .filter((o) => o.stage !== "Cancelled")
          .reduce((s, o) => s + Math.max(0, o.totalAmount - o.amountPaid), 0),
      0
    );

    const directoryRowsHtml =
      filteredCustomers.length > 0
        ? filteredCustomers
            .map((cust) => {
              const custOrders = getCustomerOrders(cust);
              const custTxns = getCustomerTransactions(cust);
              const paidTotal = custTxns.reduce(
                (s, t) => s + (Number(t.amountPaid) || 0),
                0
              );
              const balanceTotal = custOrders
                .filter((o) => o.stage !== "Cancelled")
                .reduce(
                  (s, o) => s + Math.max(0, o.totalAmount - o.amountPaid),
                  0
                );
              const isSelected = selectedCustomer?.id === cust.id;

              return `<tr class="${
                isSelected ? "selected-order-row" : ""
              }" data-pick-customer="${cust.id}">
                <td>
                  <strong>${cust.fullName}</strong><br/>
                  <small style="color:var(--text-muted);">${cust.customerCode}${
                cust.organization ? ` &bull; ${cust.organization}` : ""
              }</small>
                </td>
                <td>
                  ${
                    cust.contactNumber
                      ? `<strong>${cust.contactNumber}</strong>`
                      : `<span style="color:var(--text-muted);">No phone/contact</span>`
                  }
                  ${
                    cust.email
                      ? `<br/><small style="color:var(--text-muted);">${cust.email}</small>`
                      : ""
                  }
                </td>
                <td><strong>${custOrders.length}</strong> order(s)<br/><small style="color:var(--text-muted);">${
                custTxns.length
              } payment(s)</small></td>
                <td>
                  <strong style="color:var(--green-text);">${formatPeso(
                    paidTotal,
                    true
                  )}</strong><br/>
                  ${
                    balanceTotal > 0
                      ? `<small style="color:var(--brand-red);font-weight:600;">Bal: ${formatPeso(
                          balanceTotal,
                          true
                        )}</small>`
                      : `<small style="color:var(--text-muted);">No balance</small>`
                  }
                </td>
                <td>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    <button type="button" class="btn ${
                      isSelected ? "btn-red" : "btn-light"
                    } btn-sm" data-select-customer="${cust.id}">
                      ${isSelected ? "Viewing" : "History"}
                    </button>
                    <button type="button" class="btn btn-light btn-sm" data-edit-customer="${
                      cust.id
                    }">Edit</button>
                  </div>
                </td>
              </tr>`;
            })
            .join("")
        : `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:20px;">${
            customers.length === 0
              ? "No customers registered yet. Add a customer using the form above, or place a Custom Order to register automatically."
              : "No customer records match your search."
          }</td></tr>`;

    let detailPanelHtml = `
      <section class="module-card">
        <div class="module-top">
          <h2>Customer Order &amp; Payment History</h2>
          <span class="module-tag tag-blue">Select Customer</span>
        </div>
        <div class="empty-state-panel">
          <p class="empty-state-title">No customer selected</p>
          <p class="empty-state-desc">Register or click any customer in the directory to view their previous customized jersey orders, payment statuses, and transaction history.</p>
        </div>
      </section>
    `;

    if (selectedCustomer) {
      const custOrders = getCustomerOrders(selectedCustomer);
      const custTxns = getCustomerTransactions(selectedCustomer);
      const custPaid = custTxns.reduce(
        (s, t) => s + (Number(t.amountPaid) || 0),
        0
      );
      const custBal = custOrders
        .filter((o) => o.stage !== "Cancelled")
        .reduce((s, o) => s + Math.max(0, o.totalAmount - o.amountPaid), 0);

      const orderRowsHtml =
        custOrders.length > 0
          ? custOrders
              .map((o) => {
                const bal = Math.max(0, o.totalAmount - o.amountPaid);
                const payStatus = computeOrderPaymentStatus(
                  o.totalAmount,
                  o.amountPaid
                );
                const payCls =
                  payStatus === "Fully Paid"
                    ? "status-available"
                    : payStatus === "Partially Paid"
                    ? "status-pending"
                    : "status-out";

                return `<tr>
                  <td><strong>#${o.id}</strong><br/><small style="color:var(--text-muted);">${o.createdAt}</small></td>
                  <td>
                    <strong>${o.sublimationType}</strong><br/>
                    <small style="color:var(--text-muted);">${
                      o.totalQty
                    } pcs (${formatSizeSummary(o.sizes)}) &bull; ${
                  o.colorway
                }</small>
                  </td>
                  <td>
                    <strong>${formatPeso(o.totalAmount, true)}</strong><br/>
                    <small style="color:var(--text-muted);">Paid: ${formatPeso(
                      o.amountPaid,
                      true
                    )}${bal > 0 ? ` • Bal: ${formatPeso(bal, true)}` : ""}</small>
                  </td>
                  <td><span class="status-pill ${payCls}">${payStatus}</span></td>
                  <td><span class="module-tag tag-blue">${formatStageEcommerce(
                    o.stage
                  )}</span></td>
                  <td>
                    <button type="button" class="btn btn-light btn-sm" data-cust-open-order="${
                      o.id
                    }">Open Order &rarr;</button>
                  </td>
                </tr>`;
              })
              .join("")
          : `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:14px;">No custom orders recorded for ${selectedCustomer.fullName} yet.</td></tr>`;

      const txnRowsHtml =
        custTxns.length > 0
          ? custTxns
              .map(
                (t) => `<tr>
                  <td><strong>${t.logNo}</strong><br/><small style="color:var(--text-muted);">${t.isoDate}</small></td>
                  <td>${t.orderId}</td>
                  <td>${t.particulars}</td>
                  <td><span class="module-tag tag-blue">${t.paymentType}</span></td>
                  <td><strong>${t.paymentMethod || "Cash"}</strong>${
                  t.referenceNumber
                    ? `<br/><small style="color:var(--text-muted);">Ref: <code>${t.referenceNumber}</code></small>`
                    : ""
                }</td>
                  <td><strong style="color:var(--green-text);">${formatPeso(
                    t.amountPaid,
                    true
                  )}</strong></td>
                  <td>${
                    t.balanceRemaining === 0
                      ? `<span style="color:var(--green-text);font-weight:600;">Fully Paid</span>`
                      : `<strong style="color:var(--brand-red);">${formatPeso(
                          t.balanceRemaining,
                          true
                        )}</strong>`
                  }</td>
                </tr>`
              )
              .join("")
          : `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:14px;">No payment transactions recorded for ${selectedCustomer.fullName} yet.</td></tr>`;

      detailPanelHtml = `
        <section class="module-card">
          <div class="module-top">
            <div>
              <h2>${selectedCustomer.fullName} (${selectedCustomer.customerCode})</h2>
              <p class="module-subtitle">
                ${
                  selectedCustomer.contactNumber
                    ? `Contact: ${selectedCustomer.contactNumber}`
                    : "No contact number"
                }${
        selectedCustomer.organization
          ? ` &bull; Team/Org: ${selectedCustomer.organization}`
          : ""
      }${selectedCustomer.email ? ` &bull; ${selectedCustomer.email}` : ""}
              </p>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-light btn-sm" data-edit-customer="${
                selectedCustomer.id
              }">Edit Profile</button>
              <button type="button" class="btn btn-red btn-sm" id="custNewOrderBtn">
                + New Custom Order &rarr;
              </button>
            </div>
          </div>

          ${
            selectedCustomer.notes
              ? `<p style="font-size:0.8rem;color:var(--text-secondary);padding:8px 10px;border-radius:7px;background:var(--bg-subtle);border:1px solid var(--border-color);">
                  <strong>Customer Notes:</strong> ${selectedCustomer.notes}
                </p>`
              : ""
          }

          <div class="form-grid-3">
            <div class="revenue-block">
              <span class="billing-caption">Previous Orders</span>
              <strong class="revenue-figure">${custOrders.length}</strong>
            </div>
            <div class="revenue-block">
              <span class="billing-caption">Total Amount Paid</span>
              <strong class="revenue-figure" style="color:var(--green-text);">${formatPeso(
                custPaid,
                true
              )}</strong>
            </div>
            <div class="revenue-block">
              <span class="billing-caption">Outstanding Balance</span>
              <strong class="revenue-figure" style="color:${
                custBal > 0 ? "var(--brand-red)" : "var(--green-text)"
              };">${formatPeso(custBal, true)}</strong>
            </div>
          </div>

          <div>
            <span class="matrix-title" style="margin-bottom:6px;">Previous Custom Orders (${
              custOrders.length
            })</span>
            <div class="table-scroll">
              <table class="clean-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Specifications</th>
                    <th>Billing</th>
                    <th>Payment Status</th>
                    <th>Stage</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>${orderRowsHtml}</tbody>
              </table>
            </div>
          </div>

          <div>
            <span class="matrix-title" style="margin-bottom:6px;">Customer Transaction &amp; Payment History (${
              custTxns.length
            })</span>
            <div class="table-scroll">
              <table class="clean-table">
                <thead>
                  <tr>
                    <th>Txn / Date</th>
                    <th>Ref Order</th>
                    <th>Particulars</th>
                    <th>Type</th>
                    <th>Method &amp; Ref #</th>
                    <th>Paid</th>
                    <th>Balance</th>
                  </tr>
                </thead>
                <tbody>${txnRowsHtml}</tbody>
              </table>
            </div>
          </div>
        </section>
      `;
    }

    container.innerHTML = `
      <div class="kpi-strip">
        <div class="kpi-box">
          <span class="kpi-label">Registered Customers</span>
          <strong class="kpi-val">${totalCustomers}</strong>
          <span class="kpi-meta">Teams, schools, corporate &amp; walk-in clients</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">Associated Custom Orders</span>
          <strong class="kpi-val">${totalLinkedOrders}</strong>
          <span class="kpi-meta">Linked directly to customer records</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">Total Collected from Customers</span>
          <strong class="kpi-val kpi-green">${formatPeso(
            totalCustomerPaid,
            true
          )}</strong>
          <span class="kpi-meta">Cumulative verified payments</span>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">Unpaid Customer Balances</span>
          <strong class="kpi-val ${
            totalCustomerBalances > 0 ? "kpi-red" : ""
          }">${formatPeso(totalCustomerBalances, true)}</strong>
          <span class="kpi-meta">Remaining receivables</span>
        </div>
      </div>

      <section class="module-card">
        <div class="module-top">
          <div>
            <h2>${
              editTarget
                ? `Edit Customer Profile — ${editTarget.customerCode}`
                : "Register New Customer"
            }</h2>
            <p class="module-subtitle">
              Store customer contact information to retrieve previous orders, payments, and transaction history anytime.
            </p>
          </div>
          ${
            editTarget
              ? `<button type="button" id="custCancelEditBtn" class="btn btn-light btn-sm">Cancel Edit</button>`
              : `<span class="module-tag tag-red">Customer Directory</span>`
          }
        </div>

        <form id="customerProfileForm" novalidate>
          <div class="form-grid-4">
            <div class="field">
              <label for="custFullNameInput">Customer / Team Name *</label>
              <input type="text" id="custFullNameInput" value="${
                editTarget ? editTarget.fullName : ""
              }" placeholder="e.g., Cabuyao Eagles Basketball" required />
            </div>
            <div class="field">
              <label for="custContactInput">Contact Number / Messenger *</label>
              <input type="text" id="custContactInput" value="${
                editTarget ? editTarget.contactNumber : ""
              }" placeholder="e.g., 0917-555-0192 or FB Page" required />
            </div>
            <div class="field">
              <label for="custOrgInput">Organization / School / Team</label>
              <input type="text" id="custOrgInput" value="${
                editTarget ? editTarget.organization || "" : ""
              }" placeholder="e.g., Cabuyao Sports League" />
            </div>
            <div class="field">
              <label for="custEmailInput">Email Address (Optional)</label>
              <input type="email" id="custEmailInput" value="${
                editTarget ? editTarget.email || "" : ""
              }" placeholder="customer@gmail.com" />
            </div>
          </div>

          <div class="field">
            <label for="custNotesInput">Customer Notes / Preferred Sizing or Printing Remarks</label>
            <input type="text" id="custNotesInput" value="${
              editTarget ? editTarget.notes || "" : ""
            }" placeholder="Optional customer preferences or repeat-order notes..." />
          </div>

          <div class="module-footer-actions">
            <button type="submit" class="btn btn-red">
              ${editTarget ? "Save Customer Changes" : "+ Register Customer"}
            </button>
          </div>
        </form>
      </section>

      <div class="control-grid">
        <section class="module-card">
          <div class="module-top">
            <div>
              <h2>Customer Directory (${filteredCustomers.length})</h2>
              <p class="module-subtitle">Click a customer row to inspect their orders and payment history</p>
            </div>
            <input
              type="search"
              id="custSearchInput"
              class="toolbar-input"
              placeholder="Search name, phone, team, code..."
              value="${searchQuery}"
            />
          </div>

          <div class="table-scroll">
            <table class="clean-table orders-queue-table">
              <thead>
                <tr>
                  <th>Customer / Code</th>
                  <th>Contact Info</th>
                  <th>Orders</th>
                  <th>Paid / Balance</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>${directoryRowsHtml}</tbody>
            </table>
          </div>
        </section>

        ${detailPanelHtml}
      </div>
    `;
  }

  container?.addEventListener("input", (e) => {
    const target = e.target as HTMLElement;
    if (target.id === "custSearchInput") {
      searchQuery = (target as HTMLInputElement).value;
      render();
      restoreInputFocus("custSearchInput");
    }
  });

  container?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;

    if (target.id === "custCancelEditBtn") {
      editingCustomerId = null;
      render();
      return;
    }

    if (target.id === "custNewOrderBtn") {
      ctx.navigateTo("pos-specs");
      return;
    }

    const openOrderBtn = target.closest(
      "[data-cust-open-order]"
    ) as HTMLElement | null;
    if (openOrderBtn) {
      const orderId = openOrderBtn.getAttribute("data-cust-open-order") || undefined;
      ctx.navigateTo("pos-specs", orderId);
      return;
    }

    const editBtn = target.closest("[data-edit-customer]") as HTMLElement | null;
    if (editBtn) {
      e.stopPropagation();
      editingCustomerId = editBtn.getAttribute("data-edit-customer");
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const selectBtn = target.closest(
      "[data-select-customer]"
    ) as HTMLElement | null;
    if (selectBtn) {
      e.stopPropagation();
      selectedCustomerId = selectBtn.getAttribute("data-select-customer") || "";
      render();
      return;
    }

    const row = target.closest("[data-pick-customer]") as HTMLElement | null;
    if (row) {
      selectedCustomerId = row.getAttribute("data-pick-customer") || "";
      render();
    }
  });

  container?.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement;
    if (form.id !== "customerProfileForm") return;
    e.preventDefault();

    const fullName = (
      document.getElementById("custFullNameInput") as HTMLInputElement
    ).value.trim();
    const contactNumber = (
      document.getElementById("custContactInput") as HTMLInputElement
    ).value.trim();
    const organization = (
      document.getElementById("custOrgInput") as HTMLInputElement
    ).value.trim();
    const email = (
      document.getElementById("custEmailInput") as HTMLInputElement
    ).value.trim();
    const notes = (
      document.getElementById("custNotesInput") as HTMLInputElement
    ).value.trim();

    if (fullName.length < 2) {
      ctx.showToast("Please enter the customer or team name (min. 2 characters).");
      return;
    }
    if (!contactNumber) {
      ctx.showToast("Please enter customer contact information (phone or Messenger).");
      return;
    }

    if (!Array.isArray(ctx.state.customers)) ctx.state.customers = [];

    if (editingCustomerId) {
      const existing = ctx.state.customers.find(
        (c) => c.id === editingCustomerId
      );
      if (existing) {
        const prevSummary = `${existing.fullName} (${existing.contactNumber || "no contact"})`;
        existing.fullName = fullName;
        existing.contactNumber = contactNumber;
        existing.organization = organization;
        existing.email = email;
        existing.notes = notes;

        // Propagate updated contact to linked orders
        (ctx.state.orders || []).forEach((o) => {
          if (o.customerId === existing.id) {
            o.clientName = fullName;
            o.clientContact = contactNumber;
          }
        });

        appendAuditLog(
          ctx.state,
          "Customers",
          `Updated customer profile ${existing.customerCode} (${fullName}).`,
          {
            actionType: "system",
            recordAffected: `${existing.customerCode} — ${fullName}`,
            previousValue: prevSummary,
            updatedValue: `${fullName} (${contactNumber})`,
          }
        );
        selectedCustomerId = existing.id;
        editingCustomerId = null;
        ctx.refreshAll();
        ctx.showToast(`Updated customer profile for ${fullName}.`);
      }
      return;
    }

    const duplicate = ctx.state.customers.find(
      (c) => c.fullName.trim().toLowerCase() === fullName.toLowerCase()
    );
    if (duplicate) {
      ctx.showToast(
        `Customer "${duplicate.fullName}" (${duplicate.customerCode}) already exists. Click Edit to update their details.`
      );
      selectedCustomerId = duplicate.id;
      render();
      return;
    }

    const customerCode = generateNextCustomerCode(ctx.state.customers);
    const created: CustomerRecord = {
      id: customerCode,
      customerCode,
      fullName,
      contactNumber,
      email,
      organization,
      notes,
      createdAt: formatTimeNow(),
    };
    ctx.state.customers.unshift(created);
    selectedCustomerId = created.id;

    appendAuditLog(
      ctx.state,
      "Customers",
      `Registered new customer ${customerCode} — ${fullName} (${contactNumber}).`,
      {
        actionType: "system",
        recordAffected: `${customerCode} — ${fullName}`,
        updatedValue: `Contact: ${contactNumber}`,
      }
    );
    ctx.refreshAll();
    ctx.showToast(`Registered customer "${fullName}" (${customerCode}).`);
  });

  return { render };
}
