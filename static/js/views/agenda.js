import {
  api,
  closeModal,
  esc,
  formatDate,
  formatDateTime,
  nowInputDateTime,
  openModal,
  showToast,
} from "../api.js";

export async function renderAgenda(container, ctx) {
  const [fuRes, cliRes] = await Promise.all([api("/api/followups"), api("/api/clients")]);
  let followups = fuRes.followups;
  const clients = cliRes.clients;

  const now = new Date();
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth(); // 0-11
  let selectedDate = "";
  let statusFilter = "pending";

  const clientsWithoutFollowup = clients.filter(
    (c) => !["Venda concluída", "Perdido"].includes(c.stage) && !c.next_followup_at
  );

  container.innerHTML = `
    <div class="grid grid-2" style="align-items:start;">
      <!-- Coluna esquerda: Calendário + Clientes sem retorno -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="card">
          <div class="card-header">
            <button id="cal-prev" class="btn btn-sm btn-outline">&larr;</button>
            <h2 id="cal-month-title" class="card-title">Mês</h2>
            <button id="cal-next" class="btn btn-sm btn-outline">&rarr;</button>
          </div>
          <div id="cal-grid"></div>
          <div style="display:flex;gap:12px;font-size:11.5px;margin-top:10px;color:var(--text-muted);flex-wrap:wrap;">
            <span><span class="dot" style="display:inline-block;"></span> Pendente</span>
            <span><span class="dot overdue" style="display:inline-block;"></span> Atrasado</span>
            <span><span class="dot done" style="display:inline-block;"></span> Concluído</span>
            <button id="cal-clear-day" class="btn btn-sm btn-ghost" style="margin-left:auto;">Mostrar todos os dias</button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Leads Ativos sem Retorno Agendado (${clientsWithoutFollowup.length})</h2>
              <p class="card-subtitle">Evite deixar oportunidades esfriarem sem próxima atividade.</p>
            </div>
          </div>
          ${
            clientsWithoutFollowup.length === 0
              ? `<p class="muted">Todos os leads ativos possuem retorno definido.</p>`
              : `<div class="list-stack">
                  ${clientsWithoutFollowup
                    .map(
                      (c) => `
                    <div class="list-item">
                      <div>
                        <strong>${esc(c.name)}</strong>
                        <div class="muted" style="font-size:12px;">${esc(c.product_interest)} • ${esc(c.stage)}</div>
                      </div>
                      <button class="btn btn-sm btn-primary" data-quick-schedule="${c.id}" data-name="${esc(c.name)}">Agendar</button>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </div>
      </div>

      <!-- Coluna direita: Lista de compromissos e follow-ups -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Compromissos e Follow-ups</h2>
            <p id="fu-sub" class="card-subtitle">Gerencie retornos com lembretes internos</p>
          </div>
          <button id="fu-new-btn" class="btn btn-primary">+ Agendar Retorno</button>
        </div>

        <div class="tabs" style="margin-bottom:12px;">
          <button class="tab-btn active" data-fu-filter="pending">Pendentes</button>
          <button class="tab-btn" data-fu-filter="overdue">Atrasados</button>
          <button class="tab-btn" data-fu-filter="today">Hoje</button>
          <button class="tab-btn" data-fu-filter="completed">Concluídos</button>
          <button class="tab-btn" data-fu-filter="all">Todos</button>
        </div>

        <div id="fu-list" class="list-stack"></div>
      </div>
    </div>
  `;

  function renderCalendar() {
    const monthNames = [
      "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
      "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
    ];
    container.querySelector("#cal-month-title").textContent = `${monthNames[viewMonth]} ${viewYear}`;

    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    const weekdays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
    let html = `<div class="calendar-grid">`;
    html += weekdays.map((w) => `<div class="calendar-weekday">${w}</div>`).join("");

    for (let i = 0; i < firstDay; i++) {
      html += `<div class="calendar-day empty"></div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateIso = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const dayItems = followups.filter((f) => (f.scheduled_at || "").startsWith(dateIso));
      const isToday = dateIso === todayStr;
      const isSelected = dateIso === selectedDate;

      html += `
        <button type="button" class="calendar-day ${isToday ? "today" : ""} ${isSelected ? "selected" : ""}" data-cal-day="${dateIso}">
          <span style="font-size:12px;font-weight:700;">${d}</span>
          <div class="calendar-dots">
            ${dayItems
              .slice(0, 5)
              .map((it) => `<span class="dot ${it.completed ? "done" : it.is_overdue ? "overdue" : ""}"></span>`)
              .join("")}
          </div>
        </button>
      `;
    }
    html += `</div>`;
    const gridEl = container.querySelector("#cal-grid");
    gridEl.innerHTML = html;

    gridEl.querySelectorAll("[data-cal-day]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = btn.dataset.calDay;
        selectedDate = selectedDate === d ? "" : d;
        renderCalendar();
        renderList();
      });
    });
  }

  function renderList() {
    const listEl = container.querySelector("#fu-list");
    const subEl = container.querySelector("#fu-sub");

    const filtered = followups.filter((f) => {
      if (selectedDate && !(f.scheduled_at || "").startsWith(selectedDate)) return false;
      if (statusFilter === "pending") return f.completed === 0;
      if (statusFilter === "completed") return f.completed === 1;
      if (statusFilter === "overdue") return f.is_overdue;
      if (statusFilter === "today") return f.completed === 0 && f.is_today;
      return true;
    });

    subEl.textContent = selectedDate
      ? `Filtrando pelo dia ${formatDate(selectedDate)} (${filtered.length} registro(s))`
      : `Exibindo ${filtered.length} atividade(s)`;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state"><strong>Nenhum compromisso neste filtro</strong><span>Selecione outro filtro ou agende um novo retorno.</span></div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (f) => `
      <div class="list-item ${f.is_overdue ? "overdue" : f.is_today && !f.completed ? "today" : ""}">
        <div style="flex:1;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="${f.completed ? "text-decoration:line-through;color:var(--text-muted);" : ""}">${esc(f.title)}</strong>
            <span class="badge ${f.is_overdue ? "badge-danger" : f.completed ? "badge-success" : "badge-primary"}">
              ${f.completed ? "Concluído" : f.is_overdue ? "Atrasado" : esc(f.priority)}
            </span>
            <span class="badge">${esc(f.activity_type)}</span>
          </div>
          <div class="muted" style="font-size:12px;margin-top:3px;">
            Cliente: <strong>${esc(f.client_name)}</strong> • ${esc(formatDateTime(f.scheduled_at))}
          </div>
          ${f.description ? `<div style="font-size:12.5px;margin-top:4px;">${esc(f.description)}</div>` : ""}
        </div>
        <div class="row-actions">
          <button class="btn btn-sm ${f.completed ? "btn-outline" : "btn-success"}" data-toggle-fu="${f.id}">
            ${f.completed ? "Reabrir" : "Concluir"}
          </button>
          <button class="btn btn-sm btn-outline" data-edit-fu="${f.id}">Editar</button>
          <button class="btn btn-sm btn-danger" data-del-fu="${f.id}">Excluir</button>
        </div>
      </div>
    `
      )
      .join("");

    listEl.querySelectorAll("[data-toggle-fu]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await api(`/api/followups/${b.dataset.toggleFu}/toggle`, { method: "PATCH" });
          await reload();
          showToast("Status atualizado!", "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    listEl.querySelectorAll("[data-edit-fu]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = followups.find((x) => x.id === Number(b.dataset.editFu));
        openFollowupModal(item);
      });
    });

    listEl.querySelectorAll("[data-del-fu]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!window.confirm("Excluir este compromisso?")) return;
        try {
          await api(`/api/followups/${b.dataset.delFu}`, { method: "DELETE" });
          await reload();
          showToast("Compromisso excluído.", "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function openFollowupModal(existing = null, preClientId = null, preTitle = "") {
    const isEdit = Boolean(existing);
    const chosenClient = existing?.client_id ? String(existing.client_id) : (preClientId ? String(preClientId) : "");
    openModal(
      isEdit ? "Editar Compromisso" : "Agendar Retorno / Compromisso",
      `
        <form id="fu-form" class="form-grid">
          <div class="field field-full">
            <label for="fuf-title">Título da Atividade *</label>
            <input id="fuf-title" class="input" required value="${esc(existing?.title || preTitle)}" placeholder="Ex.: Retorno sobre simulação de portabilidade" />
          </div>
          <div class="field">
            <label for="fuf-client">Cliente Vinculado</label>
            <select id="fuf-client" class="select">
              <option value="">Atividade geral (sem cliente)</option>
              ${clients.map((c) => `<option value="${c.id}" ${String(c.id) === chosenClient ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="fuf-dt">Data e Horário *</label>
            <input id="fuf-dt" type="datetime-local" class="input" required value="${esc((existing?.scheduled_at || nowInputDateTime()).slice(0, 16))}" />
          </div>
          <div class="field">
            <label for="fuf-type">Tipo</label>
            <select id="fuf-type" class="select">
              ${["Retorno WhatsApp", "Ligação", "Envio de Proposta", "Reunião", "Pós-venda", "Outro"].map((t) => `<option value="${t}" ${existing?.activity_type === t ? "selected" : ""}>${t}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="fuf-prio">Prioridade</label>
            <select id="fuf-prio" class="select">
              ${["Baixa", "Média", "Alta"].map((p) => `<option value="${p}" ${(existing?.priority || "Média") === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field field-full">
            <label for="fuf-desc">Descrição / Próximo Passo</label>
            <textarea id="fuf-desc" class="textarea" rows="3">${esc(existing?.description || "")}</textarea>
          </div>
          <div class="field-full form-actions">
            <button type="button" class="btn btn-outline" id="fuf-cancel">Cancelar</button>
            <button type="submit" class="btn btn-primary">${isEdit ? "Salvar alterações" : "Agendar"}</button>
          </div>
        </form>
      `,
      (body) => {
        body.querySelector("#fuf-cancel").addEventListener("click", closeModal);
        body.querySelector("#fu-form").addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const payload = {
            title: body.querySelector("#fuf-title").value.trim(),
            client_id: body.querySelector("#fuf-client").value || null,
            scheduled_at: body.querySelector("#fuf-dt").value,
            activity_type: body.querySelector("#fuf-type").value,
            priority: body.querySelector("#fuf-prio").value,
            description: body.querySelector("#fuf-desc").value.trim(),
          };
          try {
            if (isEdit) {
              await api(`/api/followups/${existing.id}`, { method: "PUT", body: payload });
              showToast("Compromisso atualizado!", "success");
            } else {
              await api("/api/followups", { method: "POST", body: payload });
              showToast("Retorno agendado!", "success");
            }
            closeModal();
            await reload();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }
    );
  }

  async function reload() {
    const res = await api("/api/followups");
    followups = res.followups;
    await ctx.refreshBootstrap();
    renderCalendar();
    renderList();
  }

  container.querySelector("#cal-prev").addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderCalendar();
  });
  container.querySelector("#cal-next").addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderCalendar();
  });
  container.querySelector("#cal-clear-day").addEventListener("click", () => {
    selectedDate = "";
    renderCalendar();
    renderList();
  });

  container.querySelectorAll("[data-fu-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      statusFilter = btn.dataset.fuFilter;
      container.querySelectorAll("[data-fu-filter]").forEach((x) => x.classList.toggle("active", x === btn));
      renderList();
    });
  });

  container.querySelector("#fu-new-btn").addEventListener("click", () => openFollowupModal());
  container.querySelectorAll("[data-quick-schedule]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openFollowupModal(null, Number(btn.dataset.quickSchedule), `Retorno com ${btn.dataset.name}`);
    });
  });

  renderCalendar();
  renderList();
}
