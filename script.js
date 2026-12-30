let services = [
  { name: "Cejas", price: 0.5, duration: 60 },
  { name: "Pelo", price: 5, duration: 60 },
  { name: "Barba", price: 1, duration: 60 },
];

const state = {
  service: null,
  selectedServices: [],
  barber: "Ender Sira",
  date: null,
  time: null,
  payment: null,
  token: null,
  status: null,
  expiresAt: null,
  clockOffset: 0,
};

const supabaseUrl = "https://uwokwlaenxzipfjssilu.supabase.co";
const supabaseKey = "sb_publishable_ScX3Iip3x-IbWl-44-XraA_PN66M9Hi";
const bookingTokenKey = "newStyleBookingToken";
const pendingBookingKey = "newStylePendingBooking";
const infoView = document.querySelector("#info-view");
const reservationView = document.querySelector("#reservation-view");
const openReservation = document.querySelector("#open-reservation");
const closeReservation = document.querySelector("#close-reservation");
const infoServices = document.querySelector("#info-services");
const bookingServices = document.querySelector("#booking-services");
const dateStrip = document.querySelector("#date-strip");
const timeGrid = document.querySelector("#time-grid");
const confirmButton = document.querySelector("#confirm-reservation");
const toast = document.querySelector("#toast");
const timeSection = document.querySelector("#time-section");
const barberSection = document.querySelector("#barber-section");
const dataSection = document.querySelector("#data-section");
const paymentSection = document.querySelector("#payment-section");
const mobilePaymentDetails = document.querySelector("#mobile-payment-details");
const paymentReference = document.querySelector("#payment-reference");
const exchangeRateStatus = document.querySelector("#exchange-rate-status");
const rateRetry = document.querySelector("#rate-retry");
const reserveButton = document.querySelector("#reserve-slot");
const reservationStatus = document.querySelector("#reservation-status");
const restoreStatus = document.querySelector("#restore-status");
const restoreRetry = document.querySelector("#restore-retry");
const restartBooking = document.querySelector("#restart-booking");
const holdTimer = document.querySelector("#hold-timer");
const holdExpiredHelp = document.querySelector("#hold-expired-help");
const cashConsent = document.querySelector("#cash-consent");
const cashConsentLabel = document.querySelector("#cash-consent-label");
const confirmationResult = document.querySelector("#confirmation-result");
let exchangeRate = null;
let rateRequestInProgress = false;
let occupiedSlots = null;
let availabilityRequest = 0;
let reservationInProgress = false;
let recoveryBlocked = false;
let toastTimeout;

async function bookingRpc(name, params) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    if (!response.ok) {
      const details = await response.json();
      const error = new Error(details.message || `Error HTTP ${response.status}`);
      error.code = details.code;
      throw error;
    }
    if (response.status === 204) return null;
    return await response.json();
  } finally {
    window.clearTimeout(timeout);
  }
}

function formatUsd(amount) {
  return `$${amount.toFixed(2)} USD`;
}

function formatBs(amount, decimals = 2) {
  return `${new Intl.NumberFormat("es-VE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount)} Bs.`;
}

function caracasDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function updatePaymentTotal() {
  const total = document.querySelector("#payment-total");
  if (!state.service) {
    total.textContent = "";
    return;
  }
  const usd = formatUsd(state.service.price);
  total.textContent = exchangeRate
    ? `${usd} · ${formatBs(state.service.price * exchangeRate.USD)}`
    : usd;
}

async function loadExchangeRate() {
  if (rateRequestInProgress) return;
  rateRequestInProgress = true;
  exchangeRate = null;
  updatePaymentTotal();
  exchangeRateStatus.textContent = "Consultando la tasa BCV...";
  rateRetry.hidden = true;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch("https://bcv.today/api/v1/rate.json", {
      cache: "no-cache",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const today = caracasDate();
    if (!Number.isFinite(data.USD) || data.USD <= 0 ||
        data.date !== today || !/^\d{4}-\d{2}-\d{2}$/.test(data.effective_date) ||
        data.effective_date > today) {
      throw new Error("Tasa inválida o desactualizada");
    }
    exchangeRate = data;
    const [year, month, day] = data.effective_date.split("-");
    exchangeRateStatus.textContent =
      `Tasa BCV vigente desde ${day}/${month}/${year}: 1 USD = ${formatBs(data.USD, 4)}`;
  } catch (error) {
    console.error("No se pudo consultar la tasa BCV:", error);
    exchangeRateStatus.textContent =
      "No se pudo obtener una tasa actualizada. Consulta el monto en bolívares por WhatsApp antes de pagar.";
    rateRetry.hidden = false;
  } finally {
    window.clearTimeout(timeout);
    rateRequestInProgress = false;
    updatePaymentTotal();
  }
}

function scrollToSection(section) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  section.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
}

function revealSection(section) {
  if (!section.classList.contains("collapsed")) return;
  section.classList.remove("collapsed");
  section.classList.add("reveal");
  section.setAttribute("aria-hidden", "false");
  window.setTimeout(() => {
    scrollToSection(section);
  }, 180);
}

function renderInfoServices() {
  infoServices.innerHTML = services
    .map(
      (service) => `
        <div class="info-service">
          <strong>${service.name}</strong>
          <span>${formatUsd(service.price)}</span>
        </div>
      `,
    )
    .join("");
}

function renderBookingServices() {
  bookingServices.innerHTML = services
    .map(
      (service, index) => `
        <button class="booking-service" type="button" data-service-index="${index}">
          <div>
            <strong>${service.name}</strong>
            <small>1 hora completa</small>
          </div>
          <span class="price">${formatUsd(service.price)}</span>
        </button>
      `,
    )
    .join("");

  bookingServices.querySelectorAll(".booking-service").forEach((button) => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.serviceIndex);
      const service = services[index];
      const alreadySelected = state.selectedServices.some((item) => item.name === service.name);
      state.selectedServices = alreadySelected
        ? state.selectedServices.filter((item) => item.name !== service.name)
        : [...state.selectedServices, service];
      button.classList.toggle("selected", !alreadySelected);
      state.service = state.selectedServices.length
        ? {
            name: state.selectedServices.map((item) => item.name).join(" + "),
            price: state.selectedServices.reduce((total, item) => total + item.price, 0),
            duration: 60,
          }
        : null;
      updateSummary();
      updateProgress();
      if (state.date) renderTimes();
      if (state.service) revealSection(barberSection);
    });
  });
}

function getNextSevenDays() {
  const dates = [];
  const today = new Date(`${caracasDate()}T12:00:00Z`);

  for (let offset = 0; offset < 7; offset += 1) {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() + offset);

    if (date.getUTCDay() !== 0) {
      dates.push(date);
    }
  }

  return dates.slice(0, 7);
}

function formatDateKey(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function renderDates() {
  dateStrip.innerHTML = getNextSevenDays()
    .map(
      (date) => `
        <button class="date-button" type="button" data-date="${formatDateKey(date)}">
          <span>${date.toLocaleDateString("es-VE", { weekday: "short", timeZone: "UTC" }).replace(".", "")}</span>
          <strong>${date.getUTCDate()}</strong>
          <span>${date.toLocaleDateString("es-VE", { month: "short", timeZone: "UTC" }).replace(".", "")}</span>
        </button>
      `,
    )
    .join("");

  dateStrip.querySelectorAll(".date-button").forEach((button) => {
    button.addEventListener("click", () => {
      dateStrip.querySelectorAll(".date-button").forEach((item) => item.classList.remove("selected"));
      button.classList.add("selected");
      state.date = button.dataset.date;
      state.time = null;
      occupiedSlots = null;
      loadAvailability();
      updateSummary();
      updateProgress();
      revealSection(timeSection);
    });
  });
}

function startTime(date, time) {
  return new Date(`${date}T${time}:00-04:00`);
}

function displayTime(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

async function loadAvailability() {
  if (!state.date) return;
  const request = ++availabilityRequest;
  const date = state.date;
  occupiedSlots = null;
  timeGrid.textContent = "Consultando horarios...";
  updateReserveButton();
  try {
    const slots = await bookingRpc("booking_occupied", { p_day: date });
    if (request !== availabilityRequest || date !== state.date) return;
    if (!Array.isArray(slots) || !slots.every((slot) => {
      const start = Date.parse(slot.starts_at);
      const end = Date.parse(slot.ends_at);
      return Number.isFinite(start) && Number.isFinite(end) && end > start;
    })) throw new Error("Respuesta de disponibilidad inválida");
    occupiedSlots = slots;
    renderTimes();
  } catch (error) {
    if (request !== availabilityRequest || date !== state.date) return;
    console.error("No se pudieron consultar los horarios:", error);
    occupiedSlots = null;
    timeGrid.replaceChildren();
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "secondary-button";
    retry.textContent = "No se pudo consultar la agenda. Reintentar";
    retry.addEventListener("click", loadAvailability);
    timeGrid.append(retry);
    updateReserveButton();
  }
}

function renderTimes() {
  if (!state.date || !state.service || !occupiedSlots) return;
  const selectedTime = state.time;
  let selectedAvailable = false;
  timeGrid.replaceChildren();

  for (let minutes = 6 * 60; minutes < 22 * 60; minutes += 60) {
    const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const start = startTime(state.date, time).getTime();
    const end = start + 60 * 60000;
    const overlaps = occupiedSlots.some((slot) => start < Date.parse(slot.ends_at) && end > Date.parse(slot.starts_at));
    const unavailable = overlaps || start <= Date.now();
    const ownSelection = Boolean(state.token && time === selectedTime);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `time-button${unavailable && !ownSelection ? " booked" : ""}${time === selectedTime ? " selected" : ""}`;
    button.dataset.time = time;
    button.disabled = Boolean(state.token) || reservationInProgress || unavailable;
    const timeLabel = document.createElement("span");
    timeLabel.textContent = displayTime(time);
    button.append(timeLabel);
    if (unavailable && !ownSelection) {
      const statusLabel = document.createElement("small");
      statusLabel.textContent = overlaps ? "Ocupado" : "No disponible";
      button.append(statusLabel);
    }
    if (time === selectedTime && (!unavailable || ownSelection)) selectedAvailable = true;
    button.addEventListener("click", () => {
      state.time = time;
      renderTimes();
      updateSummary();
      updateProgress();
      revealSection(dataSection);
    });
    timeGrid.append(button);
  }

  if (selectedTime && !selectedAvailable) {
    state.time = null;
    reservationStatus.textContent = "El horario seleccionado ya no está disponible. Elige otro.";
    updateSummary();
  }
  updateReserveButton();
}

function formatSelectedDate() {
  if (!state.date) return "";
  const [year, month, day] = state.date.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString("es-VE", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function updateSummary() {
  document.querySelector("#summary-service").textContent = state.service
    ? `${state.service.name} - ${formatUsd(state.service.price)}`
    : "No seleccionado";
  updatePaymentTotal();
  document.querySelector("#summary-date").textContent =
    state.date && state.time ? `${formatSelectedDate()} · ${displayTime(state.time)}` : "Selecciona una hora";
  updateReserveButton();
  updateConfirmButton();
}

function updateReserveButton() {
  const name = document.querySelector("#customer-name").value.trim();
  const phone = document.querySelector("#customer-phone").value.trim();
  reserveButton.disabled = Boolean(state.token || reservationInProgress || recoveryBlocked) ||
    !(state.service && state.date && state.time && occupiedSlots && name.length >= 2 && /^[+0-9 ()-]{7,25}$/.test(phone));
}

function updateConfirmButton() {
  const name = document.querySelector("#customer-name").value.trim();
  const phone = document.querySelector("#customer-phone").value.trim();
  const paymentReady = state.payment === "Pago móvil"
    ? Boolean(paymentReference.value.trim())
    : state.payment === "Efectivo" && cashConsent.checked;
  const holdValid = state.status === "held" && state.expiresAt > Date.now() + state.clockOffset;
  confirmButton.disabled = reservationInProgress || recoveryBlocked || !(holdValid && state.token && state.service && state.date && state.time && name && phone && paymentReady);
}

function updateProgress() {
  let completed = 0;
  if (state.service) completed += 1;
  if (state.date) completed += 1;
  if (state.time) completed += 1;
  const name = document.querySelector("#customer-name").value.trim();
  const phone = document.querySelector("#customer-phone").value.trim();
  if (name && phone) completed += 1;

  const progress = Math.max(25, completed * 25);
  document.querySelector("#progress-bar").style.width = `${progress}%`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 5000);
}

function showReservation() {
  infoView.classList.remove("active");
  reservationView.classList.add("active");
  window.scrollTo(0, 0);
  history.replaceState(null, "", "#reserva");

  if (state.service) revealSection(barberSection);
  if (state.date) revealSection(timeSection);
  if (state.time) revealSection(dataSection);
  if (state.token) revealSection(paymentSection);
}

function showInfo() {
  reservationView.classList.remove("active");
  infoView.classList.add("active");
  window.scrollTo(0, 0);
  history.replaceState(null, "", window.location.pathname);
}

openReservation.addEventListener("click", showReservation);
closeReservation.addEventListener("click", showInfo);

document.querySelector("#customer-name").addEventListener("input", () => {
  updateReserveButton();
  updateConfirmButton();
  updateProgress();
});
document.querySelector("#customer-phone").addEventListener("input", () => {
  updateReserveButton();
  updateConfirmButton();
  updateProgress();
});

document.querySelector("#barber-select").addEventListener("change", (event) => {
  state.barber = event.target.value;
});

function selectPayment(method) {
  state.payment = method;
  document.querySelectorAll(".payment-option").forEach((button) => {
    button.classList.toggle("selected", button.dataset.payment === method);
  });
  mobilePaymentDetails.hidden = method !== "Pago móvil";
  cashConsentLabel.hidden = method !== "Efectivo";
  updateConfirmButton();
}

document.querySelectorAll(".payment-option").forEach((button) => {
  button.addEventListener("click", () => selectPayment(button.dataset.payment));
});

paymentReference.addEventListener("input", updateConfirmButton);
cashConsent.addEventListener("change", updateConfirmButton);
rateRetry.addEventListener("click", loadExchangeRate);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    loadExchangeRate();
    if (state.date && !state.token && !reservationInProgress) loadAvailability();
  }
});

function setBookingEditable(editable) {
  bookingServices.querySelectorAll("button").forEach((button) => { button.disabled = !editable; });
  dateStrip.querySelectorAll("button").forEach((button) => { button.disabled = !editable; });
  document.querySelector("#barber-select").disabled = !editable;
  document.querySelector("#customer-name").readOnly = !editable;
  document.querySelector("#customer-phone").readOnly = !editable;
  renderTimes();
}

function setPaymentEditable(editable) {
  document.querySelectorAll(".payment-option").forEach((button) => { button.disabled = !editable; });
  paymentReference.readOnly = !editable;
  cashConsent.disabled = !editable;
}

function lockReservation() {
  setBookingEditable(false);
  reserveButton.textContent = "Horario apartado";
  reservationStatus.textContent = "Horario apartado temporalmente. Finaliza la cita antes de que venza.";
  updateReserveButton();
  renderTimes();
}

function updateHoldTimer() {
  if (state.status !== "held" || !state.expiresAt) {
    holdTimer.textContent = "";
    return;
  }
  const remaining = Math.max(0, Math.ceil((state.expiresAt - Date.now() - state.clockOffset) / 1000));
  if (!remaining) {
    holdTimer.textContent = "El apartado venció. Si ya pagaste, contacta a Ender antes de reservar nuevamente.";
    holdExpiredHelp.hidden = false;
    restartBooking.hidden = false;
  } else {
    const minutes = Math.floor(remaining / 60);
    const seconds = String(remaining % 60).padStart(2, "0");
    holdTimer.textContent = `Tiempo restante para confirmar: ${minutes}:${seconds}`;
  }
  updateConfirmButton();
}

function showConfirmation() {
  confirmButton.hidden = true;
  holdExpiredHelp.hidden = true;
  restartBooking.hidden = true;
  paymentSection.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  paymentReference.readOnly = true;
  cashConsent.disabled = true;
  holdTimer.textContent = "";
  reservationStatus.textContent = "Cita agendada.";
  const message = state.status === "pending"
    ? "Pago móvil pendiente de verificación por Ender."
    : state.payment === "Efectivo"
      ? "Pagarás en efectivo en el establecimiento."
      : "Pago verificado por la barbería.";
  document.querySelector("#confirmation-message").textContent = message;
  const whatsappMessage = [
    "Hola, agendé una cita en NEW STYLE BARBER SHOP.",
    `Servicio: ${state.service.name} (${formatUsd(state.service.price)})`,
    `Barbero: ${state.barber}`,
    `Fecha: ${formatSelectedDate()}`,
    `Hora: ${displayTime(state.time)}`,
    `Nombre: ${document.querySelector("#customer-name").value.trim()}`,
    `Teléfono: ${document.querySelector("#customer-phone").value.trim()}`,
    `Método de pago: ${state.payment}`,
    ...(state.payment === "Pago móvil" ? [`Referencia de pago: ${paymentReference.value.trim()}`] : []),
    message,
  ].join("\n");
  document.querySelector("#confirmation-whatsapp").href =
    `https://wa.me/584164562717?text=${encodeURIComponent(whatsappMessage)}`;
  confirmationResult.hidden = false;
}

async function processPendingBooking(params) {
  reservationInProgress = true;
  recoveryBlocked = true;
  setBookingEditable(false);
  updateReserveButton();
  restoreRetry.hidden = true;
  restoreStatus.textContent = "Apartando horario...";
  try {
    const result = await bookingRpc("booking_create", params);
    if (!result || result.token !== params.p_token) throw new Error("Respuesta de reserva inválida");
    sessionStorage.setItem(bookingTokenKey, result.token);
    sessionStorage.removeItem(pendingBookingKey);
    reservationInProgress = false;
    await restoreReservation();
    if (state.status === "held") scrollToSection(paymentSection);
  } catch (error) {
    console.error("No se pudo apartar el horario:", error);
    if (error.code === "23P01" || error.code === "22023") {
      sessionStorage.removeItem(pendingBookingKey);
      recoveryBlocked = false;
      restoreStatus.textContent = "El horario ya no está disponible o los datos no son válidos. Elige otro horario.";
      if (state.date) await loadAvailability();
    } else {
      restoreStatus.textContent = "No se pudo verificar el apartado. Reintenta para recuperar la misma solicitud.";
      restoreRetry.hidden = false;
    }
  } finally {
    reservationInProgress = false;
    if (!state.token && restoreRetry.hidden) setBookingEditable(true);
    updateReserveButton();
    updateConfirmButton();
  }
}

reserveButton.addEventListener("click", async () => {
  if (reserveButton.disabled) return;
  try {
    const params = {
      p_token: crypto.randomUUID(),
      p_service: state.service.name,
      p_start: startTime(state.date, state.time).toISOString(),
      p_name: document.querySelector("#customer-name").value.trim(),
      p_phone: document.querySelector("#customer-phone").value.trim(),
    };
    sessionStorage.setItem(pendingBookingKey, JSON.stringify(params));
    await processPendingBooking(params);
  } catch (error) {
    console.error("No se pudo preparar la reserva:", error);
    reservationStatus.textContent = "No se pudo guardar la solicitud en esta pestaña. Revisa la configuración del navegador.";
  }
});

confirmButton.addEventListener("click", async () => {
  const name = document.querySelector("#customer-name").value.trim();
  const phone = document.querySelector("#customer-phone").value.trim();
  const reference = paymentReference.value.trim();

  if (confirmButton.disabled || !state.token || !state.service || !state.date || !state.time || !name || !phone || !state.payment ||
      (state.payment === "Pago móvil" && !reference) || (state.payment === "Efectivo" && !cashConsent.checked)) {
    showToast("Completa todos los datos antes de confirmar.");
    return;
  }

  reservationInProgress = true;
  setPaymentEditable(false);
  updateConfirmButton();
  try {
    const result = await bookingRpc("booking_submit_payment", {
      p_token: state.token,
      p_method: state.payment,
      p_reference: state.payment === "Pago móvil" ? reference : null,
    });
    if (!result || !["pending", "confirmed"].includes(result.status)) throw new Error("Respuesta de confirmación inválida");
    state.status = result.status;
    showConfirmation();
    scrollToSection(confirmationResult);
  } catch (error) {
    console.error("No se pudieron guardar los datos de pago:", error);
    await restoreReservation();
    if (state.status === "held") showToast("No se pudo confirmar. Revisa el apartado e inténtalo de nuevo.");
  } finally {
    reservationInProgress = false;
    if (state.status === "held" && !recoveryBlocked) setPaymentEditable(true);
    updateConfirmButton();
  }
});

async function restoreReservation() {
  let token;
  try {
    token = sessionStorage.getItem(bookingTokenKey);
  } catch (error) {
    console.error("No se pudo acceder al almacenamiento de esta pestaña:", error);
    restoreStatus.textContent = "No se pueden recuperar reservas al recargar esta pestaña.";
    return;
  }
  if (!token) {
    recoveryBlocked = false;
    return;
  }
  recoveryBlocked = true;
  reservationInProgress = true;
  setBookingEditable(false);
  restoreRetry.hidden = true;
  restoreStatus.textContent = "Recuperando tu reserva...";
  try {
    const saved = await bookingRpc("booking_restore", { p_token: token });
    if (!saved) {
      sessionStorage.removeItem(bookingTokenKey);
      recoveryBlocked = false;
      restoreStatus.textContent = "Tu reserva anterior ya no está activa.";
      return;
    }
    const selectedNames = typeof saved.service === "string"
      ? saved.service.split(" + ").map((name) => name.trim()).filter(Boolean)
      : [];
    const selectedServices = selectedNames
      .map((name) => services.find((item) => item.name === name))
      .filter(Boolean);
    const service = selectedServices.length
      ? {
          name: selectedServices.map((item) => item.name).join(" + "),
          price: selectedServices.reduce((total, item) => total + item.price, 0),
          duration: 60,
        }
      : null;
    const start = new Date(saved.starts_at);
    if (!service || selectedServices.length !== selectedNames.length || Number.isNaN(start.getTime()) || typeof saved.customer_name !== "string" ||
        typeof saved.customer_phone !== "string" || !["held", "pending", "confirmed", "expired", "cancelled"].includes(saved.status)) {
      throw new Error("Respuesta de reserva inválida");
    }
    state.token = token;
    state.status = saved.status;
    recoveryBlocked = false;
    if (saved.status === "expired" || saved.status === "cancelled") {
      restoreStatus.textContent = "El apartado ya no está disponible. Si ya pagaste, contacta a Ender antes de reservar de nuevo.";
      holdExpiredHelp.hidden = false;
      restartBooking.hidden = false;
      confirmButton.hidden = true;
      return;
    }
    state.service = service;
    state.selectedServices = selectedServices;
    state.date = caracasDate(start);
    const timeParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Caracas",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(start);
    state.time = `${timeParts.find((part) => part.type === "hour").value}:${timeParts.find((part) => part.type === "minute").value}`;
    document.querySelector("#customer-name").value = saved.customer_name;
    document.querySelector("#customer-phone").value = saved.customer_phone;
    bookingServices.querySelectorAll("button").forEach((button) => {
      button.classList.toggle("selected", state.selectedServices.includes(services[Number(button.dataset.serviceIndex)]));
    });
    dateStrip.querySelectorAll("button").forEach((button) => {
      button.classList.toggle("selected", button.dataset.date === state.date);
    });
    [barberSection, timeSection, dataSection].forEach((section) => {
      section.classList.remove("collapsed");
      section.setAttribute("aria-hidden", "false");
    });
    paymentSection.classList.remove("collapsed");
    paymentSection.setAttribute("aria-hidden", "false");
    if (saved.payment_method) {
      selectPayment(saved.payment_method);
      paymentReference.value = saved.payment_reference || "";
    }
    if (saved.status === "held") {
      const expiresAt = Date.parse(saved.hold_expires_at);
      const serverNow = Date.parse(saved.server_now);
      if (!Number.isFinite(expiresAt) || !Number.isFinite(serverNow)) throw new Error("Vencimiento de apartado inválido");
      state.expiresAt = Math.min(expiresAt, start.getTime());
      state.clockOffset = serverNow - Date.now();
      updateHoldTimer();
    } else {
      state.payment = saved.payment_method;
    }
    lockReservation();
    if (saved.status !== "held") showConfirmation();
    restoreStatus.textContent = "Se recuperó tu reserva de esta pestaña.";
    updateSummary();
    updateProgress();
    await loadAvailability();
  } catch (error) {
    console.error("No se pudo recuperar la reserva:", error);
    recoveryBlocked = true;
    restoreStatus.textContent = "No se pudo recuperar tu reserva. Reintenta antes de crear otra.";
    restoreRetry.hidden = false;
    return;
  } finally {
    reservationInProgress = false;
    if (state.status === "held" && !recoveryBlocked) setPaymentEditable(true);
    if (!state.token && restoreRetry.hidden) setBookingEditable(true);
    updateReserveButton();
    updateConfirmButton();
  }
}

async function resumeBooking() {
  try {
    const pending = sessionStorage.getItem(pendingBookingKey);
    if (pending) {
      const params = JSON.parse(pending);
      if (!params || typeof params.p_token !== "string") throw new Error("Solicitud guardada inválida");
      await processPendingBooking(params);
    } else {
      await restoreReservation();
    }
  } catch (error) {
    console.error("No se pudo recuperar la solicitud:", error);
    recoveryBlocked = true;
    setBookingEditable(false);
    restoreStatus.textContent = "No se pudo recuperar la solicitud. Contacta a Ender antes de reservar nuevamente.";
  }
}

async function loadPublicServices() {
  try {
    const result = await bookingRpc("booking_public_services", {});
    if (!Array.isArray(result)) throw new Error("Respuesta de servicios inválida");
    const activeServices = result
      .filter((item) => item && typeof item.name === "string" && Number.isFinite(Number(item.price_usd)) && Number.isInteger(Number(item.duration_minutes)))
      .map((item) => ({
        name: item.name,
        price: Number(item.price_usd),
        duration: Number(item.duration_minutes),
      }));
    if (!activeServices.length) throw new Error("No hay servicios activos");
    services = activeServices;
  } catch (error) {
    console.warn("Se usarán los servicios locales:", error);
  }
  renderInfoServices();
  renderBookingServices();
  renderDates();
  renderTimes();
}

restoreRetry.addEventListener("click", resumeBooking);
restartBooking.addEventListener("click", () => {
  try {
    sessionStorage.removeItem(bookingTokenKey);
    sessionStorage.removeItem(pendingBookingKey);
    window.location.reload();
  } catch (error) {
    console.error("No se pudo iniciar una nueva reserva:", error);
    restoreStatus.textContent = "No se pudo iniciar otra reserva en esta pestaña.";
  }
});

loadPublicServices();
loadExchangeRate();
resumeBooking();
window.setInterval(updateHoldTimer, 1000);
window.setInterval(() => {
  if (!document.hidden) loadExchangeRate();
}, 30 * 60 * 1000);
window.setInterval(() => {
  if (!document.hidden && state.date && !state.token && !reservationInProgress) loadAvailability();
}, 30000);

if (window.location.hash === "#reserva") {
  showReservation();
}
