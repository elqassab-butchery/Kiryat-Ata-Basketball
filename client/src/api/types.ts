/// Shapes returned by the API. Kept in sync with the Prisma schema by hand.

export type Locale = 'he';
export type Role = 'PARENT' | 'COACH' | 'ADMIN' | 'PLAYER';

/// Where a self-registered family sits in the club's review.
export type Approval = 'PENDING' | 'APPROVED' | 'DECLINED';
export type Gender = 'MALE' | 'FEMALE';
export type GroupGender = 'MALE' | 'FEMALE' | 'MIXED';

export type Grade = 'GAN_HOVA' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G9' | 'G10';

export const GRADES: Grade[] = ['GAN_HOVA', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'];

export type EnrollmentStatus = 'PENDING' | 'ACTIVE' | 'PAUSED' | 'CANCELLED';
export type PaymentPlan = 'FULL' | 'INSTALLMENTS';
export type SubscriptionStatus = 'DRAFT' | 'AWAITING_PAYMENT' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
export type InstallmentStatus = 'PENDING' | 'PAID' | 'PARTIALLY_PAID' | 'OVERDUE' | 'CANCELLED';
export type ConsentType = 'HEALTH_DECLARATION' | 'CLUB_TERMS' | 'REGISTRATION_FORM';
export type PaymentMethod = 'CASH' | 'CHECK' | 'CREDIT_CARD' | 'BANK_TRANSFER' | 'MASLAKA' | 'OTHER';
export type ScheduleChangeType = 'CANCELLED' | 'MOVED' | 'EXTRA' | 'LOCATION';
export type NotificationStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED';
export type MessageDirection = 'INBOUND' | 'OUTBOUND';
export type EventType = 'HOME_GAME' | 'AWAY_GAME';
export type RideChoice = 'RIDE' | 'SELF';

/// A sport (ענף) the club runs. `id` is a readable key, e.g. "basketball".
export interface Sport {
  id: string;
  nameHe: string;
  nameAr: string;
  icon: string;
  color: string;
  sortOrder: number;
}

export interface User {
  id: string;
  phone: string;
  /// Staff: the only sport they manage (null on an ADMIN = super admin).
  /// Family: the sport they signed up under.
  sportId?: string | null;
  /// A second guardian's phone — logs into this same account.
  secondaryPhone?: string | null;
  email: string | null;
  fullName: string;
  role: Role;
  locale: Locale;
  isActive?: boolean;
  createdAt?: string;
  lastLogin?: string | null;
  children?: Child[];
  /// COACH only — the teams this account coaches.
  coachedGroups?: { id: string; nameAr: string; nameHe: string; color: string }[];
  /// Direct marketing from the association, agreed per channel.
  marketingWhatsapp?: boolean;
  marketingEmail?: boolean;
  marketingConsentAt?: string | null;
}

export interface Season {
  id: string;
  nameAr: string;
  nameHe: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  registrationOpen: boolean;
  _count?: { groups: number; enrollments: number; subscriptions: number };
}

export interface PracticeSlot {
  id: string;
  groupId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  locationAr: string;
  locationHe: string;
  isActive: boolean;
}

export interface PricePlan {
  id: string;
  seasonId: string;
  nameAr: string;
  nameHe: string;
  annualAmount: number;
  currency: string;
  allowInstallments: boolean;
  installmentCount: number;
  installmentIntervalMonths: number;
  installmentSurcharge: number;
  siblingDiscountPercent: number;
  siblingDiscountAmount: number;
  registrationFee: number;
  isActive: boolean;
  _count?: { groups: number; subscriptions: number };
}

export interface Group {
  id: string;
  seasonId: string;
  nameAr: string;
  nameHe: string;
  descriptionAr: string | null;
  descriptionHe: string | null;
  grades: Grade[];
  gender: GroupGender;
  capacity: number;
  /// Free text shown on the public page — not a login.
  coachName: string | null;
  coachPhone: string | null;
  /// The team's page on the association's site — for the team only.
  leagueUrl?: string | null;
  /// Staff accounts allowed to take this team's register. The same link the
  /// staff screen edits from the person's side.
  coaches?: { id: string; fullName: string; phone: string }[];
  color: string;
  sortOrder: number;
  isActive: boolean;
  pricePlanId: string | null;
  pricePlan?: PricePlan | null;
  practices?: PracticeSlot[];
  season?: Season;
  enrolledCount?: number;
  spotsLeft?: number;
  isFull?: boolean;
}

export interface Installment {
  id: string;
  subscriptionId: string;
  sequence: number;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: InstallmentStatus;
  paidAt: string | null;
  subscription?: Subscription;
}

export interface Payment {
  id: string;
  subscriptionId: string;
  installmentId: string | null;
  amount: number;
  currency: string;
  method: PaymentMethod;
  status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
  paidAt: string;
  receiptNumber: string | null;
  /// The electronic series position; null for a paper-book receipt.
  receiptSerial?: number | null;
  /// When the family was last sent this receipt on WhatsApp; null if never.
  receiptSentAt?: string | null;
  notes: string | null;
  recordedBy?: { fullName: string } | null;
  installment?: { sequence: number; dueDate: string } | null;
  subscription?: Subscription;
  /// Admin ledger only — what this family still owes on the subscription the
  /// payment belongs to, as of now.
  subscriptionRemaining?: number;
}

export interface Balance {
  total: number;
  paid: number;
  remaining: number;
  nextDueDate?: string | null;
  overdueCount: number;
}

export interface Subscription {
  id: string;
  /// Admin list only — the automatic brother/sister part of discountAmount.
  siblingDiscount?: number;
  childId: string;
  enrollmentId: string;
  seasonId: string;
  pricePlanId: string;
  plan: PaymentPlan;
  status: SubscriptionStatus;
  baseAmount: number;
  discountAmount: number;
  surchargeAmount: number;
  totalAmount: number;
  currency: string;
  notes: string | null;
  createdAt: string;
  installments?: Installment[];
  payments?: Payment[];
  pricePlan?: PricePlan;
  child?: Child;
  season?: Season;
  enrollment?: Enrollment;
  balance?: Balance;
  /// Admin list only — owes nothing, judged on the money rather than on
  /// `status`, which an admin can set by hand.
  settled?: boolean;
}

/// A child enrolled in a team but never billed, so there is no subscription to
/// show. Listed alongside the real rows so the tab covers every child.
export interface UnbilledChild {
  id: string;
  firstName: string;
  lastName: string;
  parent: { id: string; fullName: string; phone: string } | null;
  groups: { id: string; nameAr: string; nameHe: string; color: string }[];
}

export interface AdminSubscriptionsResponse extends Paged<Subscription> {
  unbilled: UnbilledChild[];
}

export interface Enrollment {
  id: string;
  childId: string;
  groupId: string;
  seasonId: string;
  status: EnrollmentStatus;
  joinedAt: string;
  notes: string | null;
  group?: Group;
  child?: Child;
  subscription?: Subscription | null;
}

export interface Child {
  id: string;
  parentId: string;
  firstName: string;
  lastName: string;
  birthDate: string | null;
  gender: Gender;
  grade: Grade;
  nationalId: string | null;
  medicalNotes: string | null;
  photoUrl?: string | null;
  isActive: boolean;
  enrollments?: Enrollment[];
  parent?: { id: string; fullName: string; phone: string };
  /// The child's own login, when the club has given them one. Present on the
  /// admin listing; absent everywhere a family or a coach is reading.
  playerAccount?: { phone: string } | null;
}

export type MediaKind = 'PHOTO' | 'VIDEO';

/// One photo or clip on a player card. Files live on Cloudinary; the API only
/// ever hands back the URL.
export interface PlayerMedia {
  id: string;
  kind: MediaKind;
  url: string;
  thumbnailUrl: string | null;
  title: string | null;
  durationSec: number | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
  createdAt: string;
  uploadedBy?: { fullName: string } | null;
}

export interface PlayerTeam {
  id: string;
  nameAr: string;
  nameHe: string;
  color: string;
  coachName?: string | null;
}

/// The roster tile — enough to render a card in the grid without loading media.
export interface PlayerSummary {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string | null;
  age: number | null;
  grade: Grade;
  gender: Gender;
  photoUrl: string | null;
  teams: PlayerTeam[];
  mediaCount: number;
}

/// The full כרטיס שחקן.
export interface PlayerCard extends Omit<PlayerSummary, 'mediaCount'> {
  /// Staff only — a parent already knows their own contact details.
  parent: { id: string; fullName: string; phone: string } | null;
  /// The number the child signs in with. Only sent to the child's own parent
  /// and to admins; absent for everyone else.
  playerPhone?: string | null;
  media: PlayerMedia[];
}

export interface PlayersResponse {
  /// True for an admin, or a coach on at least one team — drives whether the
  /// upload controls render at all.
  canManage: boolean;
  /// False until Cloudinary credentials are configured on the server.
  uploadsEnabled: boolean;
  players: PlayerSummary[];
}

export interface PlayerCardResponse {
  canManage: boolean;
  /// The child's parent or an admin — may set the child's own login number.
  canEditPhone?: boolean;
  uploadsEnabled: boolean;
  player: PlayerCard;
}

/// A single-use permission slip for uploading one file straight to Cloudinary.
export interface UploadTicket {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  resourceType: 'image' | 'video';
  uploadUrl: string;
  allowedFormats: string;
  maxBytes: number;
}

export interface PracticeOccurrence {
  id: string;
  groupId: string;
  groupNameAr: string;
  groupNameHe: string;
  groupColor: string;
  date: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  locationAr: string;
  locationHe: string;
  status: 'SCHEDULED' | 'CANCELLED' | 'MOVED' | 'EXTRA' | 'LOCATION_CHANGED';
  originalDate?: string;
  originalStartTime?: string;
  reasonAr?: string | null;
  reasonHe?: string | null;
  coachName?: string | null;
  children?: { id: string; name: string }[];
}

export interface ScheduleChange {
  id: string;
  groupId: string;
  practiceSlotId: string | null;
  type: ScheduleChangeType;
  originalDate: string;
  newDate: string | null;
  newStartTime: string | null;
  newEndTime: string | null;
  newLocationAr: string | null;
  newLocationHe: string | null;
  reasonAr: string | null;
  reasonHe: string | null;
  notifiedAt: string | null;
  /// The final score once played: the club's team, then the opponent.
  ourScore?: number | null;
  theirScore?: number | null;
  createdAt: string;
  group?: { id: string; nameAr: string; nameHe: string; color: string };
}

export interface RideSignup {
  id: string;
  eventId: string;
  childId: string;
  choice: RideChoice;
  notes: string | null;
  createdAt?: string;
  child?: { id: string; firstName: string; lastName: string; parent?: { fullName: string; phone: string } };
}

export interface GameEvent {
  id: string;
  groupId: string;
  type: EventType;
  opponentAr: string | null;
  opponentHe: string | null;
  date: string;
  time: string;
  locationAr: string | null;
  locationHe: string | null;
  notesAr: string | null;
  notesHe: string | null;
  rideTime: string | null;
  rideLocationAr: string | null;
  rideLocationHe: string | null;
  sendWhatsapp: boolean;
  notifiedAt: string | null;
  /// The final score once played: the club's team, then the opponent.
  ourScore?: number | null;
  theirScore?: number | null;
  createdAt: string;
  group?: { id: string; nameAr: string; nameHe: string; color: string };
  /// Parent view: only this family's own answers. Admin view: none of this — see /rides.
  rides?: RideSignup[];
  _count?: { rides: number };
}

export interface Announcement {
  id: string;
  titleAr: string;
  titleHe: string;
  bodyAr: string;
  bodyHe: string;
  audience: 'ALL' | 'GROUP' | 'PARENT';
  groupId: string | null;
  isPinned: boolean;
  publishedAt: string | null;
  sendWhatsapp: boolean;
  notifiedAt: string | null;
  createdAt: string;
  group?: { id: string; nameAr: string; nameHe: string } | null;
  author?: { fullName: string } | null;
}

export interface NotificationLog {
  id: string;
  userId: string | null;
  toPhone: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'SMS' | 'IN_APP';
  template: string;
  body: string;
  status: NotificationStatus;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  /// The provider's id for the message, or the literal "simulated" when
  /// nothing was actually sent because the channel is not configured.
  providerRef?: string | null;
  user?: { fullName: string; phone: string } | null;
}

export interface DashboardSummary {
  childrenCount: number;
  activeEnrollments: number;
  totalDue: number;
  totalPaid: number;
  remaining: number;
  overdueCount: number;
  nextDueDate: string | null;
  upcomingPracticeCount: number;
}

export interface DashboardResponse {
  season: Season | null;
  children: Child[];
  practices: PracticeOccurrence[];
  announcements: Announcement[];
  recentChanges: ScheduleChange[];
  summary: DashboardSummary;
}

export interface SeasonMoney {
  seasonId: string;
  nameAr: string;
  nameHe: string;
  isActive: boolean;
  /// Illustrative history standing in for a season not yet recorded in the system.
  isPlaceholder?: boolean;
  billed: number;
  collected: number;
}

export interface Birthday {
  id: string;
  firstName: string;
  lastName: string;
  grade: Grade;
  turningAge: number;
  groups: { id: string; nameAr: string; nameHe: string; color: string }[];
}

export interface CoachTeam {
  id: string;
  nameAr: string;
  nameHe: string;
  color: string;
  leagueUrl: string | null;
  roster: { id: string; firstName: string; lastName: string; grade: Grade; gender: Gender; medicalNotes: string | null; parent: { fullName: string; phone: string } }[];
}

export interface CoachTeamsResponse {
  teams: CoachTeam[];
  practices: PracticeOccurrence[];
  events: GameEvent[];
}

/// A team as it appears beside a child's name — the shape every roster and
/// sibling list uses.
export interface TeamChip {
  id: string;
  nameAr: string;
  nameHe: string;
  color: string;
}

/**
 * One child's full record, opened from a team roster.
 *
 * What the API fills in depends on the caller: `nationalId` and `subscription`
 * come back null for a coach, who is not entitled to them — null there means
 * "not yours to see", which is why `canSeeMoney` says so explicitly rather
 * than leaving the UI to guess from an empty subscription.
 */
export interface CoachChildDetail {
  child: {
    id: string;
    firstName: string;
    lastName: string;
    photoUrl: string | null;
    birthDate: string | null;
    age: number | null;
    gender: Gender;
    grade: Grade;
    medicalNotes: string | null;
    registeredAt: string;
    nationalId: string | null;
    teams: (TeamChip & { enrollmentId: string; status: EnrollmentStatus; joinedAt: string; coachName: string | null })[];
  };
  parent: {
    id: string;
    fullName: string;
    phone: string;
    secondaryPhone: string | null;
    email: string | null;
    locale: Locale;
    siblings: { id: string; firstName: string; lastName: string; grade: Grade; teams: TeamChip[] }[];
  };
  attendance: {
    present: number;
    absent: number;
    total: number;
    /// null when nothing has been marked yet — not 0%, which would read as
    /// "never turns up".
    rate: number | null;
    recent: {
      id: string;
      date: string;
      present: boolean;
      note: string | null;
      practiceSlot: { group: { nameAr: string; nameHe: string; color: string } };
    }[];
  };
  /// mediaConsent: whether the parent allowed photos and videos (registration
  /// form only; null on the older forms).
  consents: { type: ConsentType; acceptedAt: string; signedName: string; mediaConsent: boolean | null }[];
  subscription: {
    id: string;
    status: SubscriptionStatus;
    plan: PaymentPlan;
    totalAmount: number;
    currency: string;
    installments: { id: string; sequence: number; dueDate: string; amount: number; paidAmount: number; status: InstallmentStatus }[];
  } | null;
  canSeeMoney: boolean;
}

/**
 * A child offered for attaching to a family.
 *
 * `hasRealParent` false means the child is still on the stand-in guardian the
 * import created — nobody the club can ring — so these are the ones to link
 * first. True means picking them moves them off a family they are already on,
 * which is worth warning about before it happens.
 */
export interface LinkableChild {
  id: string;
  firstName: string;
  lastName: string;
  grade: Grade;
  gender: Gender;
  teams: TeamChip[];
  hasRealParent: boolean;
  parent: { id: string; fullName: string; phone: string };
}

export interface LinkableChildrenResponse {
  items: LinkableChild[];
  /// How many of the returned children have no real family yet.
  unparented: number;
}

export interface CatalogResponse {
  season: Season | null;
  groups: Group[];
  pricePlans: PricePlan[];
}

export interface PricingBreakdown {
  baseAmount: number;
  discountAmount: number;
  surchargeAmount: number;
  registrationFee: number;
  totalAmount: number;
  currency: string;
  plan: PaymentPlan;
  installmentCount: number;
  siblingDiscountPercent: number;
  siblingDiscountAmount: number;
  siblingDiscountApplied: boolean;
}

export interface PreviewResponse {
  pricing: PricingBreakdown;
  schedule: { sequence: number; dueDate: string; amount: number }[];
  pricePlan: PricePlan;
}

export interface AdminStats {
  season: Season | null;
  totals: { parents: number; children: number; groups: number; enrollments: number; subscriptions: number };
  money: {
    billed: number;
    collected: number;
    outstanding: number;
    collectedAllTime: number;
    overdueInstallments: number;
    collectionRate: number;
  };
  groups: { id: string; nameAr: string; nameHe: string; color: string; capacity: number; enrolled: number; fillRate: number }[];
  recentPayments: Payment[];
  /// This season's collections, split by how they were paid.
  collectedByMethod: { method: PaymentMethod; amount: number }[];
  /// The newest electronic receipt handed out.
  lastReceipt: Payment | null;
  /// One row per season month (yyyy-MM), even months with nothing due.
  monthly: { month: string; expected: number; collected: number; missing: number }[];
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalAmount?: number;
}

export interface SiteSettings {
  club?: { nameAr: string; nameHe: string; taglineAr: string; taglineHe: string };
  contact?: {
    phone: string;
    email: string;
    addressAr: string;
    addressHe: string;
    whatsapp: string;
    facebook: string;
    instagram: string;
    /// A Google Maps link to the gym.
    mapUrl?: string;
  };
  hero?: { titleAr: string; titleHe: string; subtitleAr: string; subtitleHe: string };
  about?: { bodyAr: string; bodyHe: string };
  payment_instructions?: { titleAr: string; titleHe: string; bodyAr: string; bodyHe: string };
  registration?: { noticeAr: string; noticeHe: string };
  terms?: { bodyAr: string; bodyHe: string };
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Two-way WhatsApp conversations
// ---------------------------------------------------------------------------

/**
 * Meta only allows a free-form reply within 24 hours of the parent's last
 * message. `open` says whether the club can still type freely to this family;
 * once it is false, only an approved template will go.
 */
export interface ServiceWindow {
  open: boolean;
  /// When free-form replies stop being possible. Null once they already have.
  expiresAt: string | null;
  lastInboundAt: string | null;
}

export interface ConversationSummary {
  phone: string;
  user: { id: string; fullName: string; locale: Locale } | null;
  children: string[];
  lastMessage: {
    body: string;
    direction: MessageDirection;
    template: string;
    createdAt: string;
    hasMedia: boolean;
  } | null;
  unread: number;
  window: ServiceWindow;
}

export interface ThreadMessage {
  id: string;
  body: string;
  direction: MessageDirection;
  /// "inbound" and "reply" are the human halves of a conversation; anything
  /// else is something the system sent on its own.
  template: string;
  status: NotificationStatus;
  error: string | null;
  mediaType: string | null;
  hasMedia: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationThread {
  phone: string;
  user: {
    id: string;
    fullName: string;
    locale: Locale;
    email: string | null;
    children: { id: string; firstName: string; lastName: string }[];
  } | null;
  window: ServiceWindow;
  messages: ThreadMessage[];
}

// ---------------------------------------------------------------------------
// Homework (שיעורי בית)
// ---------------------------------------------------------------------------

export interface HomeworkTeam {
  id: string;
  nameAr: string;
  nameHe: string;
  color: string;
}

export interface Homework {
  id: string;
  groupId: string;
  title: string;
  description: string | null;
  /// Calendar date (midnight UTC), or null for "no deadline".
  dueDate: string | null;
  linkUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

/// One child's tick on a homework.
export interface HomeworkChild {
  id: string;
  firstName: string;
  lastName: string;
  done: boolean;
  doneAt: string | null;
}

/// What a family or player sees: their own children on the team, and whether each is done.
export interface FamilyHomework extends Homework {
  group: HomeworkTeam;
  children: HomeworkChild[];
}

/// What staff see in the list.
export interface StaffHomework extends Homework {
  createdById: string | null;
  group: HomeworkTeam;
  createdBy: { id: string; fullName: string } | null;
  doneCount: number;
  teamSize: number;
}

export interface HomeworkCompletions {
  homework: Homework;
  roster: HomeworkChild[];
}

// ---------------------------------------------------------------------------
// Super admin: the whole club on one screen (GET /admin/club/overview)
// ---------------------------------------------------------------------------
export interface ClubMoney {
  billed: number;
  collected: number;
  outstanding: number;
  overdueAmount: number;
  overdueInstallments: number;
  collectionRate: number;
}

export interface ClubMonth {
  month: string; // yyyy-MM
  expected: number;
  collected: number;
  missing: number;
}

export interface ClubTeam {
  id: string;
  nameHe: string;
  nameAr: string;
  color: string;
  coachName: string | null;
  capacity: number;
  enrolled: number;
  fillRate: number;
  billed: number;
  collected: number;
  outstanding: number;
  overdueAmount: number;
  overdueInstallments: number;
}

export interface ClubSportPicture {
  sport: Pick<Sport, 'id' | 'nameHe' | 'nameAr' | 'icon' | 'color'>;
  season: { id: string; nameHe: string; nameAr: string; startDate: string; endDate: string } | null;
  totals: {
    teams: number;
    capacity: number;
    players: number;
    families: number;
    children: number;
    coaches: number;
    pendingRegistrations: number;
    fillRate: number;
  };
  money: ClubMoney;
  monthly: ClubMonth[];
  collectedByMethod: { method: string; amount: number }[];
  teams: ClubTeam[];
}

export interface ClubOverview {
  generatedAt: string;
  totals: {
    sports: number;
    teams: number;
    capacity: number;
    enrolments: number;
    uniquePlayers: number;
    multiSportPlayers: number;
    families: number;
    coaches: number;
    pendingRegistrations: number;
    fillRate: number;
  };
  money: ClubMoney;
  monthly: ClubMonth[];
  collectedByMethod: { method: string; amount: number }[];
  sports: ClubSportPicture[];
  halls: ClubHall[];
  camps: (CampNumbers & {
    id: string;
    sportId: string | null;
    kind: CampKind;
    nameHe: string;
    startDate: string;
    endDate: string;
    price: number;
    capacity: number;
    registrationOpen: boolean;
  })[];
  payroll: {
    month: string;
    totals: PayrollTotals;
    rows: { id: string; fullName: string; sportIds: string[]; teams: number; monthHours: number; payType: CoachPayType | null; rate: number | null; amount: number; status: 'DUE' | 'PAID' }[];
    history: { month: string; paid: number }[];
  };
}

/// A weekly practice in a hall. Halls are the practice locations as typed.
export interface ClubHallSlot {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  sportId: string;
  team: { id: string; nameHe: string; nameAr: string; color: string };
  players: number;
}

export interface ClubHall {
  name: string;
  slots: ClubHallSlot[];
}

export interface Money4 {
  billed: number;
  paid: number;
  balance: number;
  overdue: number;
}

type TeamRef = { id: string; nameHe: string; nameAr: string; color: string };
type PersonRef = { id: string; fullName: string; phone: string };

export interface DrillPlayer extends Money4 {
  id: string;
  status: string;
  child: { id: string; firstName: string; lastName: string; grade: string; gender: string; birthDate: string | null };
  parent: PersonRef;
  sportId: string;
  team: TeamRef;
  hasSubscription: boolean;
}

export interface DrillFamily extends Money4 {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  approval: string;
  homeSportId: string | null;
  sports: string[];
  children: { id: string; firstName: string; lastName: string; teams: (TeamRef & { sportId: string })[] }[];
}

export interface DrillCoach {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  sportId: string | null;
  lastLogin: string | null;
  teams: (TeamRef & { sportId: string; players: number })[];
  players: number;
}

export interface DrillPending {
  id: string;
  sportId: string | null;
  note: string | null;
  createdAt: string;
  daysWaiting: number;
  user: PersonRef & { email: string | null };
  children: { firstName: string; lastName: string; grade: string; preferredGroup: { nameHe: string; nameAr: string } | null }[];
}

export interface DrillOverdue {
  id: string;
  sequence: number;
  dueDate: string;
  amount: number;
  paid: number;
  left: number;
  daysLate: number;
  sportId: string;
  team: TeamRef;
  child: { id: string; firstName: string; lastName: string };
  parent: PersonRef;
}

// ---------------------------------------------------------------------------
// Camps (מחנות) and coach salaries (שכר מאמנים)
// ---------------------------------------------------------------------------
export type CampKind = 'PASSOVER' | 'SUMMER' | 'OTHER';
export type CampRegistrationStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'DECLINED';

export interface Camp {
  id: string;
  sportId: string | null;
  kind: CampKind;
  nameHe: string;
  descriptionHe: string | null;
  startDate: string;
  endDate: string;
  dailyStart: string;
  dailyEnd: string;
  locationHe: string;
  price: number;
  siblingDiscount: number;
  capacity: number;
  grades: Grade[];
  registrationOpen: boolean;
}

export interface CampNumbers {
  registered: number;
  confirmed: number;
  pending: number;
  unpaid: number;
  spotsLeft: number;
  billed: number;
  collected: number;
  outstanding: number;
}

export type AdminCamp = Camp &
  CampNumbers & {
    canEdit: boolean;
    declined: number;
    invitedAt: string | null;
    /// The children the camp is for, and where they stand.
    invited: number;
    invitedRegistered: number;
    invitedDeclined: number;
    noAnswer: number;
  };

export interface CampInvitee {
  child: { id: string; firstName: string; lastName: string; grade: Grade; gender: Gender; medicalNotes: string | null };
  parent: { id: string; fullName: string; phone: string; email: string | null };
  invited: boolean;
  state: 'REGISTERED' | 'DECLINED' | 'NO_ANSWER' | 'CANCELLED';
  registration: { id: string; status: CampRegistrationStatus; price: number; paidAmount: number; paidAt: string | null; method: string | null; createdAt: string } | null;
}

export interface AdminCampRegistration {
  id: string;
  status: CampRegistrationStatus;
  price: number;
  paidAmount: number;
  paidAt: string | null;
  method: string | null;
  notes: string | null;
  createdAt: string;
  child: {
    id: string;
    firstName: string;
    lastName: string;
    grade: Grade;
    gender: Gender;
    medicalNotes: string | null;
    parent: { id: string; fullName: string; phone: string; email: string | null };
  };
}

export interface FamilyCamp extends Camp {
  sport: Pick<Sport, 'id' | 'nameHe' | 'nameAr' | 'icon' | 'color'> | null;
  spotsLeft: number;
  eligibleChildIds: string[];
  registrations: { id: string; campId: string; childId: string; status: CampRegistrationStatus; price: number; paidAmount: number; createdAt: string }[];
}

export interface FamilyCampsResponse {
  children: { id: string; firstName: string; lastName: string; grade: Grade }[];
  camps: FamilyCamp[];
}

export type CoachPayType = 'MONTHLY' | 'HOURLY';

export interface PayrollTotals {
  coaches: number;
  missingRate: number;
  due: number;
  paid: number;
  remaining: number;
}

export interface PayrollRow {
  id: string;
  fullName: string;
  phone: string;
  sportIds: string[];
  teams: { id: string; nameHe: string; nameAr: string; color: string; sportId: string; players: number }[];
  weeklyHours: number;
  monthHours: number;
  payType: CoachPayType | null;
  rate: number | null;
  rateNotes: string | null;
  suggested: number;
  amount: number;
  overridden: boolean;
  status: 'DUE' | 'PAID';
  paidAt: string | null;
  method: string | null;
  notes: string | null;
}

export interface PayrollResponse {
  month: string;
  totals: PayrollTotals;
  rows: PayrollRow[];
  history: { month: string; paid: number }[];
}

// --- physical measurements (מדדים גופניים) -----------------------------------

export type FitnessMetric = 'heightCm' | 'weightKg' | 'bodyFatPct' | 'broadJumpCm' | 'verticalJumpCm' | 'sprintSec';

export interface FitnessTest {
  id: string;
  childId: string;
  /// yyyy-MM-ddT00:00:00.000Z — a calendar day.
  measuredAt: string;
  heightCm: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  broadJumpCm: number | null;
  verticalJumpCm: number | null;
  sprintSec: number | null;
  notes: string | null;
}

export interface FitnessChild {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string | null;
  gender: Gender;
  photoUrl: string | null;
}

/// One child and their whole history, oldest test first.
export interface FitnessEntry {
  child: FitnessChild;
  tests: FitnessTest[];
}

export interface FitnessTeam {
  group: HomeworkTeam;
  retestDays: number;
  players: FitnessEntry[];
}
