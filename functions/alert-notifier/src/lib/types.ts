export interface PendingAlert {
  alertId: number;
  productId: string;
  productName: string | null;
  locationId: number;
  locationName: string;
  region: string;
  locationType: string; // STORE | ONLINE | DC
  issue: string;
  priority: number;
  onHand: number;
  daysLeft: number | null;
  suggestedAction: string;
}

export interface ScopeEntry {
  userId: string;
  displayName: string;
  email: string;
  role: string;
  scopeType: string; // ALL | REGION | STORE
  scopeValue: string;
}

export interface Recipient {
  userId: string;
  displayName: string;
  email: string;
  role: string;
}

export interface LocationGroup {
  locationId: number;
  locationName: string;
  region: string;
  locationType: string;
  alerts: PendingAlert[];
}

export interface PlannedMessage {
  kind: 'LOCATION' | 'PLANNER_DIGEST';
  recipient: Recipient;
  groups: LocationGroup[];
  alertIds: number[];
}
