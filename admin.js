const supabaseUrl = "https://uwokwlaenxzipfjssilu.supabase.co";
const supabaseKey = "sb_publishable_ScX3Iip3x-IbWl-44-XraA_PN66M9Hi";
const db = window.supabase.createClient(supabaseUrl, supabaseKey);

const loginView = document.querySelector("#login-view");
const adminView = document.querySelector("#admin-view");
const loginForm = document.querySelector("#login-form");
const loginStatus = document.querySelector("#login-status");
const adminStatus = document.querySelector("#admin-status");
const appointmentsList = document.querySelector("#appointments-list");
const paymentsList = document.querySelector("#payments-list");
const servicesList = document.querySelector("#services-list");
const blocksList = document.querySelector("#blocks-list");
const serviceDialog = document.querySelector("#service-dialog");
const toast = document.querySelector("#toast");

let staff = null;
let appointments = [];
let blocks = [];
let refreshTimer = null;
let knownPendingIds = null;
let toastTimer = null;

function setStatus(message, isError = false) {
  adminStatus.textContent = message;
  adminStatus.style.color = isError ? "var(--red)" : "var(--muted)";
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 5000);
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("es-VE", {
    timeZone: "America/Caracas",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatCurrency(value) {
  if (value === null || value === undefined) return "Sin monto";
  return new Intl.NumberFormat("es-VE", {
    style: "currency",
    currency: "USD",
  }).format(Number(value));
}

async function rpc(name, params = {}) {
  const { data, error } = await db.rpc(name, params);
  if (error) throw error;
  return data;
}

async function loadSession() {
  const { data } = await db.auth.getSession();
  if (!data.session) return false;
  try {
    staff = await rpc("staff_me");
    if (!staff) throw new Error("Tu cuenta no tiene acceso al panel.");
  } catch (error) {
    await db.auth.signOut();
    loginStatus.textContent = error.message || "No tienes permiso para ingresar.";
    return false;
  }
  showAdmin();
  return true;
}

function showAdmin() {
  loginView.hidden = true;
  adminView.hidden = false;
  document.querySelector("#staff-name").textContent =
    `${staff.display_name} · ${staff.role === "admin" ? "Administrador" : "Barbero"}`;
  document.querySelector("#staff-greeting").textContent = staff.display_name;
  document.querySelector("#services-tab").hidden = staff.role !== "admin";
  document.querySelector("#admin-services-panel").hidden = staff.role !== "admin";
  if (!staff.password_changed) {
    document.querySelector("#password-dialog").showModal();
  } else {
    loadAll();
  }
  if (refreshTimer) window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (!document.querySelector("#password-dialog").open) loadAppointments();
  }, 30000);
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const cedula = document.querySelector("#login-cedula").value.trim();
  const password = document.querySelector("#login-password").value;
  loginStatus.textContent = "Verificando...";
  try {
    if (!/^[0-9]{5,12}$/.test(cedula) || password.length < 8) {
      throw new Error("Revisa la cédula y utiliza una contraseña de al menos 8 caracteres.");
    }
    const email = `c${cedula}@newstyle.local`;
    const login = await db.auth.signInWithPassword({
      email,
      password,
    });
    if (!login.error) {
      await loadSession();
      return;
    }

    const signup = await db.auth.signUp({ email, password });
    if (signup.error) {
      throw new Error(
        signup.error.message === "User already registered"
          ? "La cuenta ya existe. Revisa la contraseña."
          : "No se pudo activar la cuenta: " + signup.error.message,
      );
    }
    if (!signup.data.session) {
      throw new Error("La cuenta fue creada, pero Supabase requiere confirmación de correo. En la configuración desactiva la confirmación de correo para cuentas internas.");
    }
    await rpc("staff_claim_pending", { p_cedula: cedula });
    await loadSession();
  } catch (error) {
    loginStatus.textContent = error.message || "No se pudo ingresar.";
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  if (refreshTimer) window.clearInterval(refreshTimer);
  await db.auth.signOut();
  staff = null;
  adminView.hidden = true;
  loginView.hidden = false;
  loginForm.reset();
  loginStatus.textContent = "";
});

document.querySelectorAll(".admin-tabs button").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".admin-tabs button").forEach((item) => item.classList.remove("active"));
    document.querySelectorAll(".admin-panel").forEach((panel) => panel.classList.remove("active"));
    button.classList.add("active");
    document.querySelector(`[data-panel="${button.dataset.tab}"]`).classList.add("active");
  });
});

function notifyPendingAppointments(pending) {
  if (knownPendingIds === null) {
    knownPendingIds = new Set(pending.map((item) => item.id));
    return;
  }
  const newItems = pending.filter((item) => !knownPendingIds.has(item.id));
  if (newItems.length && Notification.permission === "granted") {
    newItems.forEach((item) => {
      new Notification("Nueva cita por revisar", {
        body: `${item.customer_name} · ${item.service} · ${formatDate(item.starts_at)}`,
        icon: "assets/icon-192.png",
        tag: item.id,
      });
    });
  }
  knownPendingIds = new Set(pending.map((item) => item.id));
}

document.querySelector("#notify-button").addEventListener("click", async () => {
  if (!("Notification" in window)) {
    showToast("Este navegador no admite avisos.");
    return;
  }
  const permission = await Notification.requestPermission();
  showToast(permission === "granted"
    ? "Avisos activados mientras el panel esté abierto."
    : "Debes permitir las notificaciones en el navegador.");
});

function appointmentCard(item) {
  const status = item.status || "held";
  const canConfirm = item.status === "pending";
  return `
    <article class="appointment-card ${status}">
      <div class="appointment-top">
        <strong>${escapeHtml(item.customer_name)}</strong>
        <span class="appointment-status ${status}">${status === "held" ? "Apartada" : status === "pending" ? "Pago pendiente" : status === "confirmed" ? "Confirmada" : status === "cancelled" ? "Cancelada" : status}</span>
      </div>
      <div class="appointment-meta">
        <div>Servicio<strong>${escapeHtml(item.service)} · ${formatCurrency(item.price_usd)}</strong></div>
        <div>Fecha y hora<strong>${formatDate(item.starts_at)}</strong></div>
        <div>Teléfono<strong>${escapeHtml(item.customer_phone)}</strong></div>
        <div>Pago<strong>${escapeHtml(item.payment_method || "Pendiente")} ${item.payment_reference ? `· ${escapeHtml(item.payment_reference)}` : ""}</strong></div>
      </div>
      ${status === "pending" || status === "held" || status === "confirmed" ? `
        <div class="appointment-actions">
          ${canConfirm ? `<button type="button" class="confirm-action" data-status="confirmed" data-id="${item.id}">Confirmar pago</button>` : ""}
          ${status !== "cancelled" ? `<button type="button" class="cancel-action" data-status="cancelled" data-id="${item.id}">Cancelar cita</button>` : ""}
        </div>` : ""}
    </article>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderAppointments() {
  const active = appointments.filter((item) => ["held", "pending", "confirmed"].includes(item.status));
  appointmentsList.innerHTML = active.length
    ? active.map(appointmentCard).join("")
    : `<p class="empty-state">No hay citas próximas.</p>`;

  const pending = appointments.filter((item) => item.status === "pending");
  paymentsList.innerHTML = pending.length
    ? pending.map(appointmentCard).join("")
    : `<p class="empty-state">No hay pagos por verificar.</p>`;

  document.querySelectorAll("[data-status]").forEach((button) => {
    button.addEventListener("click", () => setAppointmentStatus(button.dataset.id, button.dataset.status));
  });
  notifyPendingAppointments(pending);
}

async function setAppointmentStatus(id, status) {
  const confirmText = status === "confirmed"
    ? "¿Confirmar que el pago fue recibido?"
    : "¿Cancelar esta cita?";
  if (!window.confirm(confirmText)) return;
  setStatus("Actualizando cita...");
  try {
    await rpc("booking_admin_set_status", { p_id: id, p_status: status });
    showToast(status === "confirmed" ? "Pago confirmado." : "Cita cancelada.");
    await loadAppointments();
  } catch (error) {
    setStatus(error.message || "No se pudo actualizar la cita.", true);
  }
}

async function loadAppointments() {
  const from = document.querySelector("#agenda-from").value;
  const pFrom = from ? new Date(`${from}T00:00:00-04:00`).toISOString() : null;
  try {
    appointments = await rpc("booking_admin_list", { p_from: pFrom, p_to: null });
    if (!Array.isArray(appointments)) throw new Error("Respuesta de agenda inválida.");
    renderAppointments();
    setStatus(`Actualizado ${new Date().toLocaleTimeString("es-VE")}`);
  } catch (error) {
    setStatus(error.message || "No se pudo cargar la agenda.", true);
  }
}

async function loadBlocks() {
  try {
    blocks = await rpc("booking_admin_blocks");
    if (!Array.isArray(blocks)) throw new Error("Respuesta de bloqueos inválida.");
    blocksList.innerHTML = blocks.length
      ? blocks.map((block) => `
          <article class="block-card">
            <div><strong>${formatDate(block.starts_at)} — ${formatDate(block.ends_at)}</strong><small>${escapeHtml(block.reason || "Sin motivo")}</small></div>
            <button type="button" data-unblock="${block.id}">Quitar</button>
          </article>`).join("")
      : `<p class="empty-state">No hay bloqueos activos.</p>`;
    document.querySelectorAll("[data-unblock]").forEach((button) => {
      button.addEventListener("click", () => unblock(button.dataset.unblock));
    });
  } catch (error) {
    setStatus(error.message || "No se pudieron cargar los bloqueos.", true);
  }
}

async function unblock(id) {
  if (!window.confirm("¿Quitar este bloqueo de horario?")) return;
  try {
    await rpc("booking_admin_unblock", { p_id: id });
    showToast("Bloqueo eliminado.");
    await loadBlocks();
  } catch (error) {
    setStatus(error.message || "No se pudo quitar el bloqueo.", true);
  }
}

document.querySelector("#block-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const date = document.querySelector("#block-date").value;
  const start = document.querySelector("#block-start").value;
  const end = document.querySelector("#block-end").value;
  const reason = document.querySelector("#block-reason").value.trim();
  if (!date || !start || !end) return;
  try {
    await rpc("booking_admin_block", {
      p_start: new Date(`${date}T${start}:00-04:00`).toISOString(),
      p_end: new Date(`${date}T${end}:00-04:00`).toISOString(),
      p_reason: reason,
    });
    showToast("Horario bloqueado.");
    event.target.reset();
    await loadBlocks();
  } catch (error) {
    setStatus(error.message || "No se pudo bloquear el horario.", true);
  }
});

async function loadServices() {
  if (staff.role !== "admin") return;
  try {
    const result = await rpc("booking_admin_services");
    if (!Array.isArray(result)) throw new Error("Respuesta de servicios inválida.");
    servicesList.innerHTML = result.length
      ? result.map((item) => `
          <article class="service-admin-card">
            <strong>${escapeHtml(item.name)}</strong>
            <span>${formatCurrency(item.price_usd)} · 1 hora completa</span>
            <span>${item.active ? "Activo" : "Inactivo"}</span>
            <button type="button" data-edit-service="${item.id}" data-name="${escapeHtml(item.name)}" data-price="${item.price_usd}" data-duration="${item.duration_minutes}" data-active="${item.active}">Editar</button>
          </article>`).join("")
      : `<p class="empty-state">No hay servicios configurados.</p>`;
    document.querySelectorAll("[data-edit-service]").forEach((button) => {
      button.addEventListener("click", () => openServiceDialog(button));
    });
  } catch (error) {
    setStatus(error.message || "No se pudieron cargar los servicios.", true);
  }
}

function openServiceDialog(button = null) {
  document.querySelector("#service-id").value = button?.dataset.editService || "";
  document.querySelector("#service-name").value = button?.dataset.name || "";
  document.querySelector("#service-price").value = button?.dataset.price || "";
  document.querySelector("#service-duration").value = button?.dataset.duration || "";
  document.querySelector("#service-active").checked = button ? button.dataset.active === "true" : true;
  document.querySelector("#service-dialog-title").textContent = button ? "Editar servicio" : "Nuevo servicio";
  serviceDialog.showModal();
}

async function openManualDialog() {
  const manualDialog = document.querySelector("#manual-dialog");
  const manualStatus = document.querySelector("#manual-status");
  const manualService = document.querySelector("#manual-service");
  manualStatus.textContent = "";
  document.querySelector("#manual-name").value = "";
  document.querySelector("#manual-phone").value = "";
  document.querySelector("#manual-reference").value = "";
  document.querySelector("#manual-payment").value = "Efectivo";
  document.querySelector("#manual-reference-label").hidden = true;

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  document.querySelector("#manual-date").value = today;

  try {
    let services;
    if (staff.role === "admin") {
      services = await rpc("booking_admin_services");
    } else {
      services = await rpc("booking_public_services");
      if (Array.isArray(services)) {
        services = services.map((item) => ({ ...item, id: null, active: true }));
      }
    }
    if (!Array.isArray(services)) throw new Error("No se pudieron cargar los servicios.");
    const activeServices = services.filter((item) => item.active !== false);
    manualService.innerHTML = activeServices.length
      ? activeServices.map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)} · ${formatCurrency(item.price_usd)} · 1 hora</option>`).join("")
      : `<option value="">No hay servicios disponibles</option>`;
  } catch (error) {
    manualStatus.textContent = error.message || "No se pudieron cargar los servicios.";
  }
  manualDialog.showModal();
}

document.querySelector("#new-manual-button").addEventListener("click", openManualDialog);
document.querySelector("#close-manual-dialog").addEventListener("click", () => {
  document.querySelector("#manual-dialog").close();
});

document.querySelector("#manual-payment").addEventListener("change", (event) => {
  document.querySelector("#manual-reference-label").hidden = event.target.value !== "Pago móvil";
});

document.querySelector("#manual-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = document.querySelector("#manual-name").value.trim();
  const phone = document.querySelector("#manual-phone").value.trim();
  const serviceSelect = document.querySelector("#manual-service");
  const service = Array.from(serviceSelect.selectedOptions).map((option) => option.value).join(" + ");
  const date = document.querySelector("#manual-date").value;
  const time = document.querySelector("#manual-time").value;
  const payment = document.querySelector("#manual-payment").value;
  const reference = document.querySelector("#manual-reference").value.trim();
  const status = document.querySelector("#manual-status");

  if (!name || !phone || !service || !date || !time) {
    status.textContent = "Completa todos los datos obligatorios.";
    return;
  }
  if (payment === "Pago móvil" && !reference) {
    status.textContent = "Indica la referencia del pago móvil.";
    return;
  }

  status.textContent = "Creando cita...";
  try {
    await rpc("booking_admin_create_manual", {
      p_service: service,
      p_start: new Date(`${date}T${time}:00-04:00`).toISOString(),
      p_name: name,
      p_phone: phone,
      p_payment_method: payment,
      p_payment_reference: payment === "Pago móvil" ? reference : null,
    });
    document.querySelector("#manual-dialog").close();
    showToast("Cita manual creada y confirmada.");
    await loadAppointments();
  } catch (error) {
    status.textContent = error.message || "No se pudo crear la cita manual.";
  }
});

document.querySelector("#new-service-button").addEventListener("click", () => openServiceDialog());
document.querySelector("#close-service-dialog").addEventListener("click", () => serviceDialog.close());

document.querySelector("#service-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = document.querySelector("#service-id").value || null;
  const name = document.querySelector("#service-name").value.trim();
  const price = Number(document.querySelector("#service-price").value);
  const duration = Number(document.querySelector("#service-duration").value);
  const active = document.querySelector("#service-active").checked;
  try {
    await rpc("booking_admin_save_service", {
      p_id: id,
      p_name: name,
      p_price: price,
      p_duration: duration,
      p_active: active,
    });
    serviceDialog.close();
    showToast("Servicio guardado.");
    await loadServices();
  } catch (error) {
    setStatus(error.message || "No se pudo guardar el servicio.", true);
  }
});

async function loadAll() {
  await Promise.all([loadAppointments(), loadBlocks()]);
  if (staff.role === "admin") await loadServices();
}

document.querySelector("#password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.querySelector("#new-password").value;
  const confirmation = document.querySelector("#confirm-password").value;
  const status = document.querySelector("#password-status");
  if (password.length < 8) {
    status.textContent = "La contraseña debe tener al menos 8 caracteres.";
    return;
  }
  if (password !== confirmation) {
    status.textContent = "Las contraseñas no coinciden.";
    return;
  }
  status.textContent = "Guardando...";
  try {
    const { error } = await db.auth.updateUser({ password });
    if (error) throw error;
    await rpc("staff_mark_password_changed");
    staff.password_changed = true;
    document.querySelector("#password-dialog").close();
    showToast("Contraseña guardada.");
    await loadAll();
  } catch (error) {
    status.textContent = error.message || "No se pudo guardar la contraseña.";
  }
});

document.querySelector("#refresh-button").addEventListener("click", loadAll);
document.querySelector("#agenda-from").addEventListener("change", loadAppointments);

loadSession();
