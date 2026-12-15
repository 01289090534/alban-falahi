// Customer-only QR panel. The server returns a short-lived QR image; no raw token is stored here.
(function () {
  const button = document.getElementById("customerQrButton");
  const image = document.getElementById("customerQrImage");
  const placeholder = document.getElementById("customerQrPlaceholder");
  const status = document.getElementById("customerQrStatus");
  if (!button || !image || !placeholder || !status) return;

  let expiryTimer = null;
  const endpoint = "https://qxwvuxkbcghbkztjrzon.supabase.co/functions/v1/customer-points-qr-issue";
  const arabic = (value) => String(value).replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[digit]);

  function showExpired() {
    if (expiryTimer) window.clearInterval(expiryTimer);
    expiryTimer = null;
    image.removeAttribute("src");
    image.style.display = "none";
    placeholder.style.display = "flex";
    status.textContent = "انتهت صلاحية الرمز؛ أنشئ رمزًا جديدًا عند الحاجة.";
    button.disabled = false;
    button.textContent = "إظهار QR";
  }

  function startCountdown(expiresAt) {
    if (expiryTimer) window.clearInterval(expiryTimer);
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000));
      if (remaining <= 0) {
        showExpired();
        return;
      }
      status.textContent = "الرمز صالح لمدة " + arabic(remaining) + " ثانية";
    };
    tick();
    expiryTimer = window.setInterval(tick, 1000);
  }

  async function issueQr() {
    button.disabled = true;
    button.textContent = "جاري التجهيز...";
    status.textContent = "جاري إنشاء رمز آمن صالح لمدة قصيرة...";
    try {
      let session = null;
      try { session = JSON.parse(localStorage.getItem("alban_auth_session") || "null"); } catch {}
      if (!session?.access_token) {
        status.textContent = "سجّل الدخول إلى حسابك أولًا.";
        return;
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + session.access_token
        },
        body: "{}",
        cache: "no-store"
      });
      let data = null;
      try { data = await response.json(); } catch {}
      if (response.status === 401) {
        status.textContent = "انتهت جلسة الدخول؛ سجّل الدخول مرة أخرى.";
        return;
      }
      if (!response.ok || !data?.success || typeof data.qr_data_url !== "string"
          || !data.qr_data_url.startsWith("data:image/png;base64,")) {
        status.textContent = "خدمة QR غير مفعّلة حاليًا. حاول مرة أخرى لاحقًا.";
        return;
      }

      image.src = data.qr_data_url;
      image.style.display = "block";
      placeholder.style.display = "none";
      button.textContent = "تجديد QR";
      startCountdown(data.expires_at);
    } catch (error) {
      console.error("customer QR issue", error);
      status.textContent = "تعذر الاتصال بالخدمة. تحقق من الإنترنت وحاول مرة أخرى.";
    } finally {
      button.disabled = false;
      if (button.textContent === "جاري التجهيز...") button.textContent = "إظهار QR";
    }
  }

  button.addEventListener("click", issueQr);
  window.addEventListener("pagehide", () => {
    if (expiryTimer) window.clearInterval(expiryTimer);
  }, { once: true });
})();
