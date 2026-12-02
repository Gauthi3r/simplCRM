// Example data for the page's pictures. Everything here is invented: the people, the prices and
// the dates. Addresses use example.com, example.org and example.net. Tool names, their arguments,
// the states and the attention-list rules are the real ones (see README, "Keep it true").

/** The story: one customer's record, filled in by Firebase and then by Stripe. */
export const nadia = { name: "Nadia Haddad", email: "nadia@example.net", initials: "NH" };

export const beats = [
  { n: "01", title: "Firebase brings the people", line: "Someone signs up. Their record appears." },
  { n: "02", title: "Stripe brings the money", line: "Paying, failing or lapsed, straight from Stripe." },
  { n: "03", title: "One record per customer", line: "Always current. Nothing to import, nothing to sync." },
];

/** The eight tools, each with the sentence that would trigger it and a small picture of the answer. */
export type Tool = {
  name: string;
  kind: "read" | "write";
  ask: string;
  call: string;
  view: "status" | "today" | "count" | "list" | "customer";
  /** which state of the customer card to draw, for the four tools that share it */
  step?: 0 | 1 | 2 | 3;
  note?: string;
};

export const tools: Tool[] = [
  { name: "crm_status", kind: "read", ask: "Is the data fresh?", call: "crm_status()", view: "status" },
  { name: "crm_today", kind: "read", ask: "Who needs me today?", call: "crm_today()", view: "today" },
  { name: "crm_count_customers", kind: "read", ask: "How many are paying?", call: "crm_count_customers()", view: "count" },
  { name: "crm_list_customers", kind: "read", ask: "Who signed up this week?", call: 'crm_list_customers({ sort: "newest", limit: 3 })', view: "list" },
  { name: "crm_get_customer", kind: "read", ask: "How is Tomás doing?", call: "crm_get_customer({ accountId })", view: "customer", step: 0 },
  { name: "crm_add_note", kind: "write", ask: "Note that he wants the import guide.", call: "crm_add_note({ accountId, body })", view: "customer", step: 1, note: "A note cannot be edited or deleted." },
  { name: "crm_add_follow_up", kind: "write", ask: "Remind me on Friday.", call: "crm_add_follow_up({ accountId, title, reason, dueAt })", view: "customer", step: 2, note: "It comes back in today's list on the day." },
  { name: "crm_complete_follow_up", kind: "write", ask: "Done, I sent it.", call: "crm_complete_follow_up({ accountId, followUpId })", view: "customer", step: 3, note: "Completed follow-ups are removed." },
];

export const today = {
  needsYou: [
    { tone: "red", title: "Payment failed", sub: "Yusuf Demir · failed yesterday" },
    { tone: "amber", title: "Gone quiet", sub: "Marit Solberg · paying, quiet for 16 days" },
  ],
  today: [{ tone: "ink", title: "Trial ends in 2 days", sub: "Tomás Ferreira · active this week" }],
  recent: "7 sign-ups and 2 first payments this week",
};

export const counts = [
  { label: "Paying", n: 412, tone: "green" },
  { label: "On trial", n: 118, tone: "ink" },
  { label: "Payment failing", n: 9, tone: "red" },
  { label: "Lapsed", n: 105, tone: "mut" },
];

export const latest = [
  { name: "Lotte Vermeer", initials: "LV", chip: "Trial · day 1", tone: "ink", when: "Tuesday" },
  { name: "Ibrahim Saleh", initials: "IS", chip: "Signed up", tone: "line", when: "Monday" },
  { name: "Rosa Lindqvist", initials: "RL", chip: "Paying · $29", tone: "green", when: "Monday" },
];
