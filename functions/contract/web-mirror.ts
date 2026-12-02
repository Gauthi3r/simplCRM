/**
 * The web app's mirror of the wire contract, checked against the real one.
 *
 * `web/src/lib/types.ts` restates `../src/crm/api-types.ts` rather than
 * importing it, so the web app never needs these sources or their
 * dependencies. This file is where a drift between the two fails: it is type
 * checked by `npm run typecheck` (`tsconfig.contract.json`) and never emitted
 * or run. The web file imports nothing, so this check needs no web install.
 *
 * Each line asserts that a web type and its backend counterpart are
 * assignable both ways, which catches a renamed, missing, extra or retyped
 * field and a changed literal union.
 */

import type * as Wire from "../src/crm/api-types";
import type { CrmApiRequest } from "../src/crm/api";
import type * as Web from "../../web/src/lib/types";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

export type Checks = [
  Assert<Same<Web.SessionView, Wire.CrmSessionView>>,
  Assert<Same<Web.CommercialState, Wire.CrmCommercialState>>,
  Assert<Same<Web.ProductHealth, Wire.CrmProductHealth>>,
  Assert<Same<Web.PlanView, Wire.CrmPlan>>,
  Assert<Same<Web.AttentionKind, Wire.CrmAttentionKind>>,
  Assert<Same<Web.AttentionItem, Wire.CrmAttentionItem>>,
  Assert<Same<Web.TodayView, Wire.CrmTodayView>>,
  Assert<Same<Web.CustomerQuery, Wire.CrmCustomerQuery>>,
  Assert<Same<Web.CustomerListItem, Wire.CrmCustomerListItem>>,
  Assert<Same<Web.CustomerListView, Wire.CrmCustomerListView>>,
  Assert<Same<Web.NoteView, Wire.CrmNoteView>>,
  Assert<Same<Web.FollowUpView, Wire.CrmFollowUpView>>,
  Assert<Same<Web.CustomerDetailView, Wire.CrmCustomerDetailView>>,
  Assert<Same<Web.ProjectionStatusView, Wire.CrmProjectionStatusView>>,
  Assert<Same<Web.SourceStatus, Wire.CrmSourceStatus>>,
  Assert<Same<Web.WakeUpOutcome, Wire.CrmWakeUpOutcome>>,
  Assert<Same<Web.WakeUpStatusView, Wire.CrmWakeUpStatusView>>,
  Assert<Same<Web.StatusView, Wire.CrmStatusView>>,
  Assert<Same<Web.MutationResult, Wire.CrmMutationResult>>,
  Assert<Same<Web.FollowUpMutationResult, Wire.CrmFollowUpMutationResult>>,
  Assert<Same<Web.ConnectionReturnKind, Wire.CrmMcpReturnKind>>,
  Assert<Same<Web.ConnectionRequest, Wire.CrmMcpConnectionView>>,
  Assert<Same<Web.ConnectionSummary, Wire.CrmMcpConnectionSummary>>,
  Assert<Same<Web.ConnectionsView, Wire.CrmMcpConnectionsView>>,
  Assert<Same<Web.RevokeConnectionResult, Wire.CrmMcpRevokeView>>,
  Assert<Same<Web.ConnectionDecision, Wire.CrmMcpDecisionView>>,
  Assert<Same<Web.DailyStatsDay, Wire.CrmDailyStatsDay>>,
  Assert<Same<Web.GrowthHistoryView, Wire.CrmGrowthHistoryView>>,
  Assert<Same<Web.RevenueView, Wire.CrmRevenueView>>,
  Assert<Same<Web.RevenueStatusView, Wire.CrmRevenueStatusView>>,
  // The request bodies the web client sends name exactly the keys the
  // dispatcher accepts (it refuses unknown ones).
  Assert<Same<keyof Web.CreateNoteInput | "operation", keyof Extract<CrmApiRequest, { operation: "createNote" }>>>,
  Assert<Same<keyof Web.AddFollowUpInput | "operation", keyof Extract<CrmApiRequest, { operation: "addFollowUp" }>>>,
];
