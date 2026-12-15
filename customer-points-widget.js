// تحديث رصيد النقاط من endpoint آمن في صفحات المتجر.
(function () {
  // صفحة الحساب تجلب الرصيد بالفعل من customer-account-secure؛ لا نكرر الطلب هنا.
  if (document.querySelector(".falahi-loyalty-card")) return;

  let inFlight = false;
  async function refreshCustomerPoints() {
    if (inFlight || document.visibilityState === "hidden") return;
    const customerId = localStorage.getItem("alban_customer_id");
    let session = null;
    try { session = JSON.parse(localStorage.getItem("alban_auth_session") || "null"); } catch {}
    if (!customerId || !session?.access_token) return;

    inFlight = true;
    try {
      const response = await fetch(
        "https://qxwvuxkbcghbkztjrzon.supabase.co/functions/v1/customer-points-secure",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + session.access_token
          },
          body: JSON.stringify({ customer_id: customerId }),
          cache: "no-store"
        }
      );
      if (!response.ok) return;
      const data = await response.json();
      if (!data?.success) return;

      const pointsData = data.points || {};
      const points = Math.max(0, Number(pointsData.balance ?? pointsData.total_points ?? 0));
      const value = Math.max(0, Number(pointsData.value_egp ?? 0));
      const pointValue = Math.max(0, Number(pointsData.point_value ?? 0.005));
      const expiring = Math.max(0, Number(pointsData.expiring_soon_points ?? 0));
      const arabic = (n) => String(n).replace(/\\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[digit]);
      const pointsText = arabic(Math.floor(points).toLocaleString("en-US"));
      const valueText = arabic(value.toFixed(2).replace(".", "٫")) + " ج.م";
      const rateText = arabic(pointValue.toFixed(3).replace(".", "٫")) + " ج.م";

      const setText = (id, text) => {
        const element = document.getElementById(id);
        if (element && element.textContent !== text) element.textContent = text;
      };
      setText("pointsText", "رصيدك " + pointsText + " نقطة • كل نقطة = " + rateText);
      setText("totalPoints", pointsText);
      setText("value", valueText);
      setText("soon", arabic(Math.floor(expiring).toLocaleString("en-US")));
      setText("bonusBalance", pointsText + " نقطة = " + valueText);
      setText("bonusText", "متاح " + pointsText + " نقطة = " + valueText);
      setText("points", "🎁 البونص: " + pointsText + " نقطة = " + valueText);
      setText("balance", valueText);

      const mini = document.getElementById("topPoints");
      if (mini) {
        const badge = document.createElement("span");
        badge.className = "points-badge";
        badge.textContent = "🎁 البونص: " + pointsText + " نقطة = " + valueText;
        mini.replaceChildren(badge);
        mini.style.display = "flex";
      }
    } catch (error) {
      console.error("customer points widget", error);
    } finally {
      inFlight = false;
    }
  }

  refreshCustomerPoints();
  // تحديث أقل تكرارًا لتقليل طلبات الشبكة، مع تحديث عند عودة العميل للصفحة.
  const refreshInterval = window.setInterval(refreshCustomerPoints, 60_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshCustomerPoints();
  });
  window.addEventListener("focus", refreshCustomerPoints);
  window.addEventListener("pagehide", () => window.clearInterval(refreshInterval), { once: true });
})();
