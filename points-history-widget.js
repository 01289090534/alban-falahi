// سجل النقاط: مخفي افتراضيًا ويظهر كاملًا عند الضغط.
(async function () {
  try {
    const id = localStorage.getItem("alban_customer_id");
    let session = null;
    try { session = JSON.parse(localStorage.getItem("alban_auth_session") || "null"); } catch {}
    const box = document.getElementById("history");
    if (!id || !session?.access_token || !box) return;

    const card = box.closest(".card");
    const title = card?.querySelector(".section");
    if (title) {
      title.style.cursor = "pointer";
      title.style.userSelect = "none";
      title.setAttribute("role", "button");
      title.setAttribute("aria-expanded", "false");
      title.innerHTML = '⭐ سجل النقاط <span id="historyArrow" style="font-size:15px;display:inline-block;transition:transform .2s">▼</span>';
      box.style.display = "none";
      title.onclick = () => {
        const open = box.style.display !== "none";
        box.style.display = open ? "none" : "block";
        title.setAttribute("aria-expanded", String(!open));
        const arrow = document.getElementById("historyArrow");
        if (arrow) arrow.style.transform = open ? "rotate(0deg)" : "rotate(180deg)";
      };
    }

    // customer-points-widget.js starts first and shares the same secure response.
    let data = window.customerPointsPromise ? await window.customerPointsPromise : null;
    if (!data?.success) {
      const response = await fetch(
        "https://qxwvuxkbcghbkztjrzon.supabase.co/functions/v1/customer-points-secure",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + session.access_token
          },
          body: JSON.stringify({ customer_id: id }),
          cache: "no-store"
        }
      );
      if (!response.ok) return;
      data = await response.json();
    }
    if (!data?.success) return;

    const rows = Array.isArray(data.points_history) ? data.points_history : [];
    const arabic = (n) => String(n).replace(/\\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[digit]);
    const dateTime = (value) => {
      try {
        return new Date(value).toLocaleString("ar-EG", {
          year: "numeric", month: "short", day: "numeric",
          hour: "numeric", minute: "2-digit"
        });
      } catch { return value || ""; }
    };

    if (!rows.length) {
      box.innerHTML = '<div class="empty">لا يوجد سجل نقاط حتى الآن</div>';
      return;
    }

    box.innerHTML = rows.map((row) => {
      const earned = Number(row.points_earned || 0);
      const used = Number(row.points_used || 0);
      const label = earned > 0
        ? "⭐ كسبت " + arabic(Math.floor(earned)) + " نقطة"
        : used > 0
          ? "➖ استخدمت " + arabic(Math.floor(used)) + " نقطة"
          : "🔄 حركة نقاط";
      const kind = row.kind ? " (" + String(row.kind).replace(/[&<>"']/g, "") + ")" : "";
      return '<div class="row"><span>' + label + '<small style="color:#888">' + kind + '</small></span><strong>' + dateTime(row.created_at) + '</strong></div>';
    }).join("");
  } catch (error) {
    console.error("points history", error);
  }
})();
