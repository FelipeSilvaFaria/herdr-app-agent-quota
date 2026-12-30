import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, run, settings, theme, window } from "herdr";
import { QuotaStore, quotaProvider } from "./quota.js";

const statuses = {
  working: { label: "Working", color: "working", rank: 2 },
  blocked: { label: "Needs you", color: "blocked", rank: 4 },
  done: { label: "Done", color: "done", rank: 3 },
  idle: { label: "Idle", color: "idle", rank: 1 },
  unknown: { label: "Unknown", color: "unknown", rank: 0 },
};

function statusOf(agent) {
  return statuses[agent.status] ?? statuses.unknown;
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export default class AgentQuota extends View {
  init(_props, cx) {
    this.usage = new QuotaStore();
    this.fetching = false;
    this.width = 320;
    if (checking()) return;
    if (!this.usage.canCollect) return;
    cx.timer.after(0, cx => {
      cx.spawn(async () => this.usage.migrate());
      this.refresh(cx);
    });
    cx.timer.every(30000, cx => this.refresh(cx));
  }

  refresh(cx, force = false) {
    if (!window()?.visible || this.fetching) return;
    const providers = new Set(agents().map(quotaProvider).filter(Boolean));
    if (!providers.size) return;
    this.fetching = true;
    cx.spawn(async cx => {
      try {
        await this.usage.refresh(providers, nowSeconds(), force);
      } finally {
        this.fetching = false;
        cx.notify();
      }
    });
    if (force) cx.notify();
  }

  agentRow(t, agent, now) {
    const status = statusOf(agent);
    const title = /^\d+$/.test(agent.tab_name ?? "") ? agent.space_name : agent.tab_name;
    const provider = this.usage.canCollect && quotaProvider(agent);
    const program = agent.program?.name || agent.app;
    const details = [program, agent.space_name !== title && agent.space_name].filter(Boolean).join(" · ");
    const windows = this.usage.windowsFor(agent, now);
    const orange = settings().dark ? "#ff9f43" : "#9a4600";
    const quotaLine = this.width < 240 ? v_flex().gap(3) : h_flex().gap(6);
    return v_flex().id(`quota-agent-${agent.address}`).flex_none().min_w(0).px(10).py(8).gap(6).rounded(7)
      .bg(agent.focused ? t.selected : t.surface).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run("pane.focus", { pane: agent.pane }))
      .child(h_flex().items_center().gap(6).min_w(0)
        .child(div().size(7).rounded_full().flex_none().bg(t[status.color]))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground)
          .child(title || program || agent.address))
        .child(div().flex_none().text_size(11).text_color(t[status.color]).child(status.label)))
      .when(Boolean(details), row => row.child(div().pl(13).min_w(0).truncate().text_size(11).text_color(t.muted).child(details)))
      .when(windows.length > 0, row => row.child(quotaLine.pl(13).children(windows.map(period => {
        const remaining = Math.floor(period.remaining);
        const color = remaining < 10 ? t.ansi1 : remaining < 25 ? orange : t.ansi2;
        return h_flex().id(`quota-${agent.address}-${period.label}`).px(5).gap(4).rounded(4).bg(t.canvas)
          .items_center().text_size(11).tooltip(`${period.label} account limit · percent remaining and time until reset`)
          .child(div().text_color(t.muted).child(period.label))
          .child(div().font_semibold().text_color(color).child(`${remaining}%`))
          .child(div().text_color(t.muted).child(period.eta));
      }))))
      .when(Boolean(provider) && !windows.length, row => row.child(div().pl(13).text_size(11).text_color(t.muted)
        .child(this.fetching ? "Checking quota…" : "Quota unavailable")));
  }

  render() {
    const t = theme();
    const now = nowSeconds();
    const list = agents().slice().sort((a, b) => statusOf(b).rank - statusOf(a).rank);
    const canRefresh = this.usage.canCollect && list.some(agent => quotaProvider(agent));
    return v_flex().id("agent-quota").size_full().min_h(0).bg(t.chrome).px(10).pt(7).pb(10)
      .on_size_change((size, cx) => {
        const width = size.width / settings().zoom;
        if (width === this.width) return;
        this.width = width;
        cx.notify();
      })
      .child(h_flex().h(35).px(2).flex_none().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child("Agent quota"))
        .when(canRefresh, row => row.child(div().id("quota-refresh").flex_none().px(6).py(3).rounded(4)
          .text_size(11).text_color(this.fetching ? t.dim : t.muted)
          .hover(s => s.bg(t.hover)).cursor_pointer().tooltip("Refresh quotas for local agents")
          .on_click((_event, cx) => this.refresh(cx, true)).child(this.fetching ? "Refreshing…" : "Refresh"))))
      .child(v_flex().id("quota-agents").flex_1().min_h(0).gap(5).overflow_y_scrollbar().mode("hover")
        .when(!list.length, scroller => scroller.child(div().px(2).py(6).text_color(t.muted).text_size(12)
          .child("Agents appear here when they report a status.")))
        .children(list.map(agent => this.agentRow(t, agent, now))));
  }
}
