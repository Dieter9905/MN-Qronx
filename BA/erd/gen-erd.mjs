import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = process.env.ERD_SCHEMA
  ? path.resolve(process.env.ERD_SCHEMA)
  : path.resolve(OUT, '../../backend/prisma/schema.prisma');

// ---------------------------------------------------------------- palette
const C = {
  ink: '#0F172A', muted: '#475569', faint: '#64748B', line: '#CBD5E1',
  paper: '#FFFFFF', canvas: '#F8FAFC',
  auth: '#4F46E5', work: '#0F766E', calendar: '#0369A1',
  notify: '#B45309', commerce: '#BE123C', growth: '#7C3AED', support: '#15803D',
};
const DOMAIN = {
  auth:     { name: 'TÀI KHOẢN & XÁC THỰC', color: C.auth },
  work:     { name: 'CÔNG VIỆC & KHÔNG GIAN', color: C.work },
  calendar: { name: 'LỊCH & TRƯỜNG HỌC', color: C.calendar },
  notify:   { name: 'THIẾT BỊ & THÔNG BÁO', color: C.notify },
  commerce: { name: 'GÓI & THANH TOÁN', color: C.commerce },
  growth:   { name: 'TĂNG TRƯỞNG', color: C.growth },
  support:  { name: 'HỖ TRỢ KHÁCH HÀNG', color: C.support },
};

// ---------------------------------------------------------------- geometry
const W = 6800, H = 4600;
const HEADER = 60, ROW = 34, PAD = 12;

const PANELS = [
  { id: 'auth', x: 100, y: 220, w: 1600, h: 1310 },
  { id: 'growth', x: 100, y: 1630, w: 1600, h: 1050 },
  { id: 'support', x: 100, y: 2780, w: 1600, h: 1100 },
  { id: 'work', x: 2000, y: 220, w: 2400, h: 1780 },
  { id: 'commerce', x: 2000, y: 2150, w: 2400, h: 1750 },
  { id: 'calendar', x: 4580, y: 220, w: 2120, h: 1500 },
  { id: 'notify', x: 4580, y: 1820, w: 2120, h: 1800 },
];

// box: x,y,w; height derived from fields. side ports in [0..1].
const T = {
  Role: { x: 160, y: 360, w: 520, domain: 'auth', table: 'roles',
    fields: [
      ['roleId','int','PK'],['roleName','RoleName','UK'],['description','string?',''],
    ]},
  RefreshToken: { x: 160, y: 590, w: 520, domain: 'auth', table: 'refresh_tokens',
    fields: [
      ['tokenId','int','PK'],['userId','int','FK'],['token','string','UK'],
      ['expiresAt','datetime',''],['createdAt','datetime',''],
    ]},
  PasswordResetRequest: { x: 160, y: 880, w: 520, domain: 'auth', table: 'password_reset_requests',
    fields: [
      ['resetRequestId','int','PK'],['userId','int','FK'],['resetToken','string','UK'],
      ['expiresAt','datetime',''],['usedAt','datetime?',''],
    ]},
  EmailVerificationCode: { x: 160, y: 1170, w: 520, domain: 'auth', table: 'email_verification_codes',
    fields: [
      ['emailVerificationId','int','PK'],['email','string',''],['code','string',''],
      ['expiresAt','datetime',''],['usedAt','datetime?',''],
    ]},
  User: { x: 850, y: 640, w: 720, domain: 'auth', table: 'app_users',
    fields: [
      ['userId','int','PK'],['roleId','int','FK'],['fullName','string',''],
      ['email','string','UK'],['passwordHash','string',''],['googleId','string?','UK'],
      ['plan','Plan',''],['points','int',''],['inviteCode','string?','UK'],
      ['planExpiresAt','datetime?',''],['isActive','bool',''],['createdAt','datetime',''],
    ]},

  Category: { x: 2060, y: 380, w: 600, domain: 'work', table: 'categories',
    fields: [
      ['categoryId','int','PK'],['userId','int','FK'],['categoryName','string',''],
      ['colorCode','string?',''],['isActive','bool',''],
    ]},
  Task: { x: 2060, y: 700, w: 720, domain: 'work', table: 'tasks',
    fields: [
      ['taskId','int','PK'],['userId','int','FK'],['categoryId','int?','FK'],
      ['taskWorkspaceId','int?','FK'],['parentTaskId','int?','FK'],['title','string',''],
      ['status','TaskStatus',''],['priority','TaskPriority',''],['dueAt','datetime',''],
      ['deletedAt','datetime?',''],
    ]},
  TaskShare: { x: 2060, y: 1200, w: 720, domain: 'work', table: 'task_shares',
    fields: [
      ['shareId','int','PK'],['taskId','int','FK'],['assigneeId','int','FK'],
      ['sharedById','int','FK'],['doneAt','datetime?',''],
    ]},
  Subtask: { x: 2860, y: 380, w: 560, domain: 'work', table: 'subtasks',
    fields: [
      ['subtaskId','int','PK'],['taskId','int','FK'],['content','string',''],
      ['isCompleted','bool',''],['displayOrder','int',''],
    ]},
  Reminder: { x: 2860, y: 700, w: 560, domain: 'work', table: 'reminders',
    fields: [
      ['reminderId','int','PK'],['taskId','int','FK'],['remindAt','datetime',''],
      ['status','ReminderStatus',''],['snoozeCount','int',''],['nagCount','int',''],
    ]},
  Workspace: { x: 3480, y: 380, w: 560, domain: 'work', table: 'workspaces',
    fields: [
      ['workspaceId','int','PK'],['ownerId','int','FK'],['type','WorkspaceType',''],
      ['name','string',''],['inviteCode','string?','UK'],
    ]},
  WorkspaceMember: { x: 3480, y: 700, w: 560, domain: 'work', table: 'workspace_members',
    fields: [
      ['workspaceMemberId','int','PK'],['workspaceId','int','FK'],['userId','int','FK'],
      ['role','WorkspaceRole',''],['isDefault','bool',''],
    ]},

  ExternalCalendar: { x: 4650, y: 380, w: 650, domain: 'calendar', table: 'external_calendars',
    fields: [
      ['externalCalendarId','int','PK'],['userId','int','FK'],['name','string',''],
      ['url','string',''],['isActive','bool',''],['lastSyncedAt','datetime?',''],
    ]},
  ExternalEvent: { x: 5370, y: 380, w: 600, domain: 'calendar', table: 'external_events',
    fields: [
      ['externalEventId','int','PK'],['calendarId','int','FK'],['uid','string',''],
      ['title','string',''],['startsAt','datetime',''],['endsAt','datetime',''],
    ]},
  SchoolLink: { x: 4650, y: 760, w: 650, domain: 'calendar', table: 'school_links',
    fields: [
      ['schoolLinkId','int','PK'],['workspaceId','int','FK UK'],['name','string',''],
      ['icsUrl','string?',''],['lastSyncedAt','datetime?',''],
    ]},
  ScheduleSlot: { x: 5370, y: 760, w: 600, domain: 'calendar', table: 'schedule_slots',
    fields: [
      ['scheduleSlotId','int','PK'],['schoolLinkId','int','FK'],['title','string',''],
      ['weekDay','int',''],['startTime','string',''],['endTime','string',''],
    ]},
  SchoolAccount: { x: 4650, y: 1120, w: 650, domain: 'calendar', table: 'school_accounts',
    fields: [
      ['schoolAccountId','int','PK'],['workspaceId','int','FK UK'],['schoolCode','string',''],
      ['username','string',''],['status','string',''],['lastSyncedAt','datetime?',''],
    ]},

  Subscription: { x: 2060, y: 2300, w: 660, domain: 'commerce', table: 'subscriptions',
    fields: [
      ['subscriptionId','int','PK'],['userId','int','FK'],['plan','Plan',''],
      ['cycle','BillingCycle',''],['status','SubscriptionStatus',''],
      ['startedAt','datetime',''],['expiresAt','datetime',''],
    ]},
  PaymentOrder: { x: 2790, y: 2300, w: 660, domain: 'commerce', table: 'payment_orders',
    fields: [
      ['orderId','int','PK'],['orderCode','string','UK'],['userId','int','FK'],
      ['plan','Plan',''],['amount','int',''],['status','OrderStatus',''],['paidAt','datetime?',''],
    ]},
  BillingEvent: { x: 3520, y: 2300, w: 640, domain: 'commerce', table: 'billing_events',
    fields: [
      ['billingEventId','int','PK'],['provider','BillingProvider',''],['eventType','string',''],
      ['externalId','string','UK'],['orderId','int?','LOGIC'],['amount','int?',''],
    ]},
  BillingSetting: { x: 2060, y: 2700, w: 660, domain: 'commerce', table: 'billing_settings',
    fields: [
      ['settingId','int','PK'],['bankId','string?',''],['bankAccount','string?',''],
      ['syncEnabled','bool',''],['lastSyncAt','datetime?',''],
    ]},
  FamilyMember: { x: 2790, y: 2700, w: 660, domain: 'commerce', table: 'family_members',
    fields: [
      ['familyMemberId','int','PK'],['ownerId','int','FK'],['memberId','int','FK UK'],
      ['shareProgress','bool',''],
    ]},

  PointTransaction: { x: 160, y: 1780, w: 600, domain: 'growth', table: 'point_transactions',
    fields: [
      ['pointTransactionId','int','PK'],['userId','int','FK'],['amount','int',''],
      ['reason','string',''],['createdAt','datetime',''],
    ]},
  Invitation: { x: 160, y: 2080, w: 600, domain: 'growth', table: 'invitations',
    fields: [
      ['invitationId','int','PK'],['inviterId','int','FK'],['inviteeId','int','FK'],
      ['inviteCode','string',''],['status','InvitationStatus',''],['creditedAt','datetime?',''],
    ]},
  AiUsage: { x: 1040, y: 1780, w: 520, domain: 'growth', table: 'ai_usage',
    fields: [
      ['aiUsageId','int','PK'],['userId','int','FK'],['usageDate','string',''],['count','int',''],
    ]},

  SupportConversation: { x: 160, y: 2930, w: 600, domain: 'support', table: 'support_conversations',
    fields: [
      ['supportConversationId','int','PK'],['userId','int','FK UK'],['status','SupportStatus',''],
      ['lastMessageAt','datetime',''],['unreadForAdmin','int',''],
    ]},
  SupportMessage: { x: 980, y: 2930, w: 560, domain: 'support', table: 'support_messages',
    fields: [
      ['supportMessageId','int','PK'],['conversationId','int','FK'],['authorId','int?','FK'],
      ['senderRole','SupportSender',''],['body','string',''],['createdAt','datetime',''],
    ]},
  SupportAttachment: { x: 980, y: 3260, w: 560, domain: 'support', table: 'support_attachments',
    fields: [
      ['supportAttachmentId','int','PK'],['messageId','int','FK'],['mimeType','string',''],
      ['sizeBytes','int',''],
    ]},

  Device: { x: 4650, y: 1980, w: 620, domain: 'notify', table: 'devices',
    fields: [
      ['deviceId','int','PK'],['userId','int','FK'],['deviceToken','string','UK'],
      ['platform','Platform',''],['isActive','bool',''],
    ]},
  WebPushSubscription: { x: 4650, y: 2290, w: 620, domain: 'notify', table: 'web_push_subscriptions',
    fields: [
      ['subscriptionId','int','PK'],['userId','int','FK'],['endpoint','string','UK'],
      ['userAgent','string?',''],['lastUsedAt','datetime?',''],
    ]},
  NotificationSetting: { x: 4650, y: 2600, w: 620, domain: 'notify', table: 'notification_settings',
    fields: [
      ['notificationSettingId','int','PK'],['userId','int','FK UK'],['alarmSound','string',''],
      ['defaultSnoozeMinutes','int',''],['vibrationEnabled','bool',''],
    ]},
  CustomSound: { x: 4650, y: 2910, w: 620, domain: 'notify', table: 'custom_sounds',
    fields: [
      ['customSoundId','int','PK'],['userId','int','FK'],['name','string',''],
      ['mimeType','string',''],['sizeBytes','int',''],
    ]},
  NotificationLog: { x: 5370, y: 1980, w: 620, domain: 'notify', table: 'notification_logs',
    fields: [
      ['notificationLogId','int','PK'],['reminderId','int','FK'],['deviceId','int?','FK'],
      ['action','NotificationAction',''],['sentAt','datetime',''],
    ]},
  AppSetting: { x: 5370, y: 2290, w: 620, domain: 'notify', table: 'app_settings',
    fields: [
      ['key','string','PK'],['value','string',''],['updatedAt','datetime',''],
    ]},
};

// ---------------------------------------------------------------- edges
// child = side carrying the FK (crow's foot unless one), parent = referenced side.
const E = [
  { id:'role', child:'User', field:'roleId', parent:'Role',
    from:['left',.06], to:['right',.50] },
  { id:'refresh', child:'RefreshToken', field:'userId', parent:'User',
    from:['right',.50], to:['left',.16] },
  { id:'reset', child:'PasswordResetRequest', field:'userId', parent:'User',
    from:['right',.50], to:['left',.30] },

  { id:'category', child:'Category', field:'userId', parent:'User',
    from:['left',.50], to:['right',.14] },
  { id:'task', child:'Task', field:'userId', parent:'User',
    from:['left',.30], to:['right',.26] },
  { id:'workspace', child:'Workspace', field:'ownerId', parent:'User',
    from:['left',.40], to:['right',.05] },
  { id:'wsmember', child:'WorkspaceMember', field:'userId', parent:'User',
    from:['left',.50], to:['right',.36] },
  { id:'share-assignee', child:'TaskShare', field:'assigneeId', parent:'User',
    from:['left',.25], to:['right',.47] },
  { id:'share-sharedby', child:'TaskShare', field:'sharedById', parent:'User',
    from:['left',.55], to:['right',.57] },
  { id:'extcal', child:'ExternalCalendar', field:'userId', parent:'User',
    from:['left',.40], to:['top',.35] },

  { id:'device', child:'Device', field:'userId', parent:'User',
    from:['left',.30], to:['right',.68] },
  { id:'webpush', child:'WebPushSubscription', field:'userId', parent:'User',
    from:['left',.50], to:['right',.78] },
  { id:'notifsetting', child:'NotificationSetting', field:'userId', parent:'User',
    from:['left',.50], to:['right',.88], one:true },
  { id:'sound', child:'CustomSound', field:'userId', parent:'User',
    from:['left',.50], to:['right',.97] },

  { id:'subscription', child:'Subscription', field:'userId', parent:'User',
    from:['left',.30], to:['bottom',.12] },
  { id:'orders', child:'PaymentOrder', field:'userId', parent:'User',
    from:['top',.30], to:['bottom',.38] },
  { id:'family-owner', child:'FamilyMember', field:'ownerId', parent:'User',
    from:['bottom',.25], to:['bottom',.65] },
  { id:'family-member', child:'FamilyMember', field:'memberId', parent:'User',
    from:['bottom',.60], to:['bottom',.87], one:true },

  { id:'points', child:'PointTransaction', field:'userId', parent:'User',
    from:['right',.50], to:['left',.60] },
  { id:'inviter', child:'Invitation', field:'inviterId', parent:'User',
    from:['right',.35], to:['left',.70] },
  { id:'invitee', child:'Invitation', field:'inviteeId', parent:'User',
    from:['right',.65], to:['left',.78] },
  { id:'aiusage', child:'AiUsage', field:'userId', parent:'User',
    from:['left',.40], to:['left',.50] },

  { id:'support-conv', child:'SupportConversation', field:'userId', parent:'User',
    from:['right',.50], to:['left',.90], one:true },
  { id:'support-author', child:'SupportMessage', field:'authorId', parent:'User',
    from:['left',.40], to:['left',.97] },

  { id:'task-category', child:'Task', field:'categoryId', parent:'Category',
    from:['top',.40], to:['bottom',.50] },
  { id:'subtask', child:'Subtask', field:'taskId', parent:'Task',
    from:['left',.50], to:['right',.25] },
  { id:'reminder', child:'Reminder', field:'taskId', parent:'Task',
    from:['left',.40], to:['right',.55] },
  { id:'task-repeat', child:'Task', field:'parentTaskId', parent:'Task',
    from:['bottom',.75], to:['left',.75], self:true,
    via:[[2600,1160],[1980,1160],[1980,1008]] },
  { id:'task-share', child:'TaskShare', field:'taskId', parent:'Task',
    from:['top',.30], to:['bottom',.45] },
  { id:'task-workspace', child:'Task', field:'taskWorkspaceId', parent:'Workspace',
    from:['top',.80], to:['bottom',.25],
    via:[[2640,660],[3000,660]] },
  { id:'ws-wsmember', child:'WorkspaceMember', field:'workspaceId', parent:'Workspace',
    from:['top',.70], to:['bottom',.70] },
  { id:'ws-school', child:'SchoolLink', field:'workspaceId', parent:'Workspace',
    from:['left',.50], to:['right',.65], one:true,
    via:[[4480,900]] },
  { id:'ws-schoolaccount', child:'SchoolAccount', field:'workspaceId', parent:'Workspace',
    from:['left',.50], to:['right',.85], one:true,
    via:[[4510,1250]] },
  { id:'school-slot', child:'ScheduleSlot', field:'schoolLinkId', parent:'SchoolLink',
    from:['left',.50], to:['right',.50] },
  { id:'extcal-event', child:'ExternalEvent', field:'calendarId', parent:'ExternalCalendar',
    from:['left',.50], to:['right',.50] },

  { id:'notif-reminder', child:'NotificationLog', field:'reminderId', parent:'Reminder',
    from:['left',.35], to:['right',.70],
    via:[[4470,1950],[4470,1050],[3450,1050]] },
  { id:'notif-device', child:'NotificationLog', field:'deviceId', parent:'Device',
    from:['left',.65], to:['right',.60] },
  { id:'billing-order', child:'BillingEvent', field:'orderId', parent:'PaymentOrder',
    from:['left',.40], to:['right',.60], logical:true },

  { id:'support-msg', child:'SupportMessage', field:'conversationId', parent:'SupportConversation',
    from:['left',.15], to:['right',.60] },
  { id:'support-attach', child:'SupportAttachment', field:'messageId', parent:'SupportMessage',
    from:['top',.50], to:['bottom',.50] },

  { id:'email-logical', child:'EmailVerificationCode', parent:'User',
    from:['right',.80], to:['left',.40], logical:true, many:true },
].filter(Boolean);

// user-relationship long routes that share designed corridors
const VIA = {
  device:        [[4450,2070],[1900,2070]],
  webpush:       [[4450,2070],[1900,2070]],
  notifsetting:  [[4450,2070],[1900,2070]],
  sound:         [[4450,2070],[1900,2070]],
  extcal:        [[4520,330],[1900,330]],
  subscription:  [[1860,2437],[1860,1160],[940,1160]],
  orders:        [[2990,2245],[1880,2245],[1880,1320],[1120,1320]],
  'family-owner':[[1720,3000],[1720,1370],[1320,1370]],
  'family-member':[[1740,3010],[1740,1400],[1476,1400]],
  points:        [[780,1902]],
  inviter:       [[800,2177]],
  invitee:       [[840,2261]],
  aiusage:       [[860,1864]],
  'support-conv':[[880,3052]],
  'support-author':[[900,3041]],
  'email-logical':[[820,1372],[820,870]],
};

// ---------------------------------------------------------------- notes
const NOTES = [
  { x: 2060, y: 1520, w: 1720, h: 250, kind: 'warn', title: 'GHI CHÚ THIẾT KẾ',
    lines: [
      '• Task.turnAssigneeId và User.referrerId cố ý KHÔNG đặt khóa ngoại.',
      '• Xóa việc là xóa mềm qua deletedAt; scheduler purge sau 30 ngày.',
      '• Việc trong STUDENT/TEAM dùng gói của owner không gian.',
      '• Workspace PERSONAL không gửi header X-Workspace.',
    ]},
  { x: 1040, y: 2080, w: 520, h: 220, kind: 'note', title: 'INVITATION',
    lines: [
      'Hai FK cùng trỏ về User:',
      'inviterId  → người mời',
      'inviteeId  → người được mời',
    ]},
  { x: 160, y: 3260, w: 600, h: 240, kind: 'note', title: 'HỖ TRỢ',
    lines: [
      'Mỗi người dùng có tối đa',
      'một hội thoại (userId UK).',
      'authorId có thể NULL khi',
      'tài khoản admin bị xóa.',
    ]},
  { x: 5370, y: 1120, w: 600, h: 250, kind: 'note', title: 'LỊCH HỌC',
    lines: [
      'Workspace STUDENT gắn tối đa',
      'một SchoolLink và một',
      'SchoolAccount. ScheduleSlot',
      'thuộc về SchoolLink.',
    ]},
  { x: 2060, y: 3120, w: 1380, h: 250, kind: 'note', title: 'THANH TOÁN',
    lines: [
      'BillingEvent.orderId chỉ là tham chiếu logic, không FK —',
      'để webhook ngân hàng ghi nhận được cả khi đơn chưa tồn tại.',
      'BillingSetting là bảng singleton (settingId = 1).',
      'AppSetting là bảng cấu hình độc lập, không quan hệ.',
    ]},
  { x: 100, y: 3980, w: 4320, h: 210, kind: 'plain', title: 'BA QUAN HỆ KHÔNG KHÓA NGOẠI — CÓ CHỦ ĐÍCH',
    lines: [
      'User.referrerId (ai giới thiệu) và Task.turnAssigneeId (đến lượt ai) là Int trần:',
      'người dùng có thể bị xóa khỏi danh sách giao việc mà không làm hỏng dữ liệu cũ.',
      'EmailVerificationCode khớp User qua email; BillingEvent.orderId khớp PaymentOrder.orderId.',
    ]},
];

// ---------------------------------------------------------------- parse + validate schema
function parseSchema(file) {
  const src = fs.readFileSync(file, 'utf8');
  const models = {};
  for (const m of src.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const fields = [];
    for (const raw of m[2].split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('//') || line.startsWith('@@')) continue;
      const f = line.match(/^(\w+)\s+([A-Za-z]\w*)(\[\])?(\?)?(?:\s+(.*))?$/);
      if (!f) continue;
      fields.push({ name: f[1], type: f[2], list: !!f[3], opt: !!f[4], rest: f[5] || '' });
    }
    models[m[1]] = { name: m[1], fields };
  }
  return models;
}
const schema = parseSchema(SCHEMA);
const modelNames = new Set(Object.keys(schema));
let errors = 0;
for (const [name, t] of Object.entries(T)) {
  if (!schema[name]) { console.error('MISSING MODEL', name); errors++; continue; }
  const sf = new Set(schema[name].fields.map(f => f.name));
  for (const [f] of t.fields) if (!sf.has(f)) { console.error('MISSING FIELD', name, f); errors++; }
}
for (const e of E) {
  if (!T[e.child] || !T[e.parent]) { console.error('BAD EDGE TABLE', e.id); errors++; continue; }
  if (e.field) {
    const f = schema[e.child]?.fields.find(x => x.name === e.field);
    if (!f) { console.error('BAD FK FIELD', e.id, e.field); errors++; }
  }
}
const realFk = Object.values(schema).reduce((n, m) =>
  n + m.fields.filter(f => /@relation\([^)]*fields:/.test(f.rest)).length, 0);
console.log(`schema: ${modelNames.size} model, ${realFk} FK that; boxes: ${Object.keys(T).length}, edges: ${E.length}`);
if (errors) { console.error(errors + ' validation errors'); process.exit(1); }

// derive heights + model name
for (const [n,t] of Object.entries(T)) { t._name = n; t.h = HEADER + t.fields.length * ROW + PAD; }

// ---------------------------------------------------------------- helpers
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const rectOf = t => [t.x, t.y, t.x + t.w, t.y + t.h];
const sidePoint = (t, [side, f]) => {
  // keep left/right ports on the body rows, never on the coloured header
  const top = t.y + HEADER + 6, body = t.h - HEADER - 12;
  if (side === 'left') return [t.x, top + f * body];
  if (side === 'right') return [t.x + t.w, top + f * body];
  if (side === 'top') return [t.x + f * t.w, t.y];
  return [t.x + f * t.w, t.y + t.h];
};
const normal = side => side === 'left' ? [-1,0] : side === 'right' ? [1,0] : side === 'top' ? [0,-1] : [0,1];
const inward = side => normal(side).map(v => -v);

// ---------------------------------------------------------------- router
const CELL = 10, GW = W / CELL, GH = H / CELL;
const obstacles = new Uint8Array(GW * GH);
function markRect(x1, y1, x2, y2, pad = 14) {
  const a = Math.max(0, Math.floor((x1 - pad) / CELL));
  const b = Math.min(GW - 1, Math.ceil((x2 + pad) / CELL));
  const c = Math.max(0, Math.floor((y1 - pad) / CELL));
  const d = Math.min(GH - 1, Math.ceil((y2 + pad) / CELL));
  for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) obstacles[y * GW + x] = 1;
}
for (const t of Object.values(T)) markRect(t.x, t.y, t.x + t.w, t.y + t.h);
for (const n of NOTES) markRect(n.x, n.y, n.x + n.w, n.y + n.h);
for (const p of PANELS) markRect(p.x + 20, p.y + 20, p.x + 750, p.y + 68, 10);
// title zone + outer margin
markRect(0, 0, W, 170, 0);

const occupied = new Uint16Array(GW * GH);
const DIRS = [[1,0],[0,1],[-1,0],[0,-1]];
const DIRIDX = new Map(DIRS.map((d,i)=>[d.join(','),i]));

class Heap {
  constructor(){ this.a=[]; }
  push(f,n){ const a=this.a; a.push([f,n]); let i=a.length-1; while(i>0){ const p=(i-1)>>1; if(a[p][0]<=a[i][0]) break; [a[p],a[i]]=[a[i],a[p]]; i=p; } }
  pop(){ const a=this.a; if(!a.length) return null; const top=a[0], end=a.pop();
    if(a.length){ a[0]=end; let i=0; for(;;){ let l=i*2+1,r=l+1,s=i;
      if(l<a.length&&a[l][0]<a[s][0])s=l; if(r<a.length&&a[r][0]<a[s][0])s=r;
      if(s===i)break; [a[s],a[i]]=[a[i],a[s]]; i=s; } } return top; }
  get size(){ return this.a.length; }
}

const blocked = (x,y) => x<2 || y<2 || x>=GW-2 || y>=GH-2 || obstacles[y*GW+x] === 1;

function astar(sx, sy, sdir, gx, gy, gdir, softPenalty = true) {
  if (sx===gx && sy===gy) return [[sx,sy]];
  const N = GW*GH*4;
  const g = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const startState = (sy*GW+sx)*4 + sdir;
  g[startState] = 0;
  const h0 = (Math.abs(gx-sx)+Math.abs(gy-sy))*10;
  const heap = new Heap(); heap.push(h0, startState);
  const goalCode = gdir; // -1 means "any arrival direction"
  while (heap.size) {
    const [f, st] = heap.pop();
    const dir = st & 3, idx = st >> 2, y = (idx / GW)|0, x = idx % GW;
    if (x===gx && y===gy && (goalCode < 0 || dir===goalCode)) {
      const out=[]; let s=st;
      while (s !== -1) { const i=s>>2; out.push([i%GW,(i/GW)|0]); s=prev[s]; }
      return out.reverse();
    }
    const base = g[st];
    for (let nd=0; nd<4; nd++) {
      if (nd === (dir+2)%4) continue;
      if (nd !== dir && base + 0.001 > g[st]) { /* turn allowed */ }
      const nx = x + DIRS[nd][0], ny = y + DIRS[nd][1];
      if (blocked(nx,ny)) continue;
      let cost = 10 + (nd===dir ? 0 : 38);
      if (softPenalty) {
        const occ = occupied[ny*GW+nx];
        if (occ) cost += Math.min(90, 45 + occ*15);
      }
      const ng = base + cost;
      const ns = (ny*GW+nx)*4 + nd;
      if (ng + 0.01 < g[ns]) {
        g[ns] = ng;
        prev[ns] = st;
        const h = (Math.abs(gx-nx)+Math.abs(gy-ny))*10;
        heap.push(ng+h, ns);
      }
    }
  }
  return null;
}

function nearestFree(x, y) {
  if (!blocked(x,y)) return [x,y];
  for (let r=1; r<8; r++) for (let dy=-r; dy<=r; dy++) for (let dx=-r; dx<=r; dx++) {
    if (!blocked(x+dx,y+dy)) return [x+dx,y+dy];
  }
  return [x,y];
}

function route(e) {
  const child = T[e.child], parent = T[e.parent];
  const [psx, psy] = sidePoint(child, e.from);
  const [pex, pey] = sidePoint(parent, e.to);
  // short direct connector: ports closer than 120px would need an impossible U-turn
  if (Math.hypot(pex-psx, pey-psy) <= 120) {
    return [[psx,psy],[pex,pey]];
  }
  const n1 = normal(e.from[0]), n2 = normal(e.to[0]);
  const stub = 30;
  const s0 = [psx + n1[0]*stub, psy + n1[1]*stub];
  const t0 = [pex + n2[0]*stub, pey + n2[1]*stub];
  const startDir = DIRIDX.get(n1.join(','));
  const endDir = DIRIDX.get(inward(e.to[0]).join(','));
  let s = [Math.round(s0[0]/CELL), Math.round(s0[1]/CELL)];
  let t = [Math.round(t0[0]/CELL), Math.round(t0[1]/CELL)];
  s = nearestFree(s[0], s[1]); t = nearestFree(t[0], t[1]);

  let vias = (e.via || VIA[e.id] || []);
  // VIA with 0 y means "same y as the previous point" (kept for readability)
  vias = vias.map(v => [v[0], v[1] === 0 ? null : v[1]]);

  // if a via is given, complete its y from the source port when 0
  vias = vias.map((v, i) => [v[0], v[1] == null ? null : v[1]]);
  let pts = [];
  let cur = s, curDir = startDir;
  let goals = [];
  for (const v of vias) {
    if (v[1] == null) continue;
    goals.push([Math.round(v[0]/CELL), Math.round(v[1]/CELL)]);
  }
  goals.push(t);

  let all = [ [s[0]*CELL, s[1]*CELL] ];
  for (let i=0; i<goals.length; i++) {
    const goal = nearestFree(goals[i][0], goals[i][1]);
    const last = i === goals.length-1;
    let seg = astar(cur[0], cur[1], curDir, goal[0], goal[1], last ? endDir : -1);
    if (!seg && last) seg = astar(cur[0], cur[1], curDir, goal[0], goal[1], -1);
    if (!seg) { console.warn('NO ROUTE', e.id, cur, goal); return null; }
    // drop first point of each subsequent segment
    const add = (i===0 ? seg : seg.slice(1));
    all.push(...add.map(([x,y]) => [x*CELL, y*CELL]));
    // direction arriving at goal
    const p2 = seg[seg.length-2], p1 = seg[seg.length-1];
    if (p2) curDir = DIRIDX.get(`${Math.sign(p1[0]-p2[0])},${Math.sign(p1[1]-p2[1])}`) ?? curDir;
    cur = goal;
  }

  // to real ports
  const pathPts = [ [psx,psy], ...all, [pex,pey] ];
  // mark occupancy
  for (const [x,y] of all) { const ix=Math.round(x/CELL), iy=Math.round(y/CELL); if (ix>=0&&iy>=0&&ix<GW&&iy<GH) occupied[iy*GW+ix]++; }
  for (let i=0;i<all.length-1;i++) {
    const [x1,y1]=all[i], [x2,y2]=all[i+1];
    if (x1===x2) { const a=Math.min(y1,y2)/CELL, b=Math.max(y1,y2)/CELL; for(let y=a;y<=b;y++){const ix=x1/CELL,iy=Math.round(y);if(ix>=0&&iy>=0&&ix<GW&&iy<GH)occupied[iy*GW+ix]++;} }
    if (y1===y2) { const a=Math.min(x1,x2)/CELL, b=Math.max(x1,x2)/CELL; for(let x=a;x<=b;x++){const iy=y1/CELL,ix=Math.round(x);if(ix>=0&&iy>=0&&ix<GW&&iy<GH)occupied[iy*GW+ix]++;} }
  }
  return pathPts;
}

// remove staircase detours when a straight orthogonal run is obstacle-free
function clearRun(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (dx !== 0 && dy !== 0) return false;
  const n = Math.max(1, Math.round(Math.hypot(dx, dy) / 8));
  for (let k = 1; k < n; k++) {
    const x = Math.round((a[0] + dx * k / n) / CELL);
    const y = Math.round((a[1] + dy * k / n) / CELL);
    if (blocked(x, y)) return false;
  }
  return true;
}
function straighten(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = out[out.length - 1];
    let far = i;
    for (let k = pts.length - 1; k > i; k--) {
      const b = pts[k];
      if ((a[0] === b[0] || a[1] === b[1]) && clearRun(a, b)) { far = k; break; }
    }
    out.push(pts[far]);
    i = far;
  }
  return out;
}

function simplify(pts) {
  const out = [];
  for (const p of pts) {
    if (out.length && out[out.length-1][0]===p[0] && out[out.length-1][1]===p[1]) continue;
    out.push(p);
  }
  for (let i=1;i<out.length-1;) {
    const a=out[i-1], b=out[i], c=out[i+1];
    if ((a[0]===b[0]&&b[0]===c[0])||(a[1]===b[1]&&b[1]===c[1])) out.splice(i,1);
    else i++;
  }
  return out;
}

function rounded(pts, r=16) {
  if (pts.length < 3) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i=1;i<pts.length-1;i++) {
    const [ax,ay]=pts[i-1], [bx,by]=pts[i], [cx,cy]=pts[i+1];
    const l1 = Math.hypot(bx-ax, by-ay), l2 = Math.hypot(cx-bx, cy-by);
    const rr = Math.min(r, l1/2, l2/2);
    const p1 = [bx + (ax-bx)/l1*rr, by + (ay-by)/l1*rr];
    const p2 = [bx + (cx-bx)/l2*rr, by + (cy-by)/l2*rr];
    d += ` L${p1[0].toFixed(1)},${p1[1].toFixed(1)} Q${bx},${by} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  const z = pts[pts.length-1];
  d += ` L${z[0]},${z[1]}`;
  return d;
}

function marker(px, py, side, kind) {
  const [nx,ny] = normal(side);
  const [tx,ty] = [ny, nx]; // tangent
  let s = '';
  if (kind === 'one') {
    const cx = px + nx*11, cy = py + ny*11;
    s += `<path d="M${cx-tx*8},${cy-ty*8} L${cx+tx*8},${cy+ty*8}" />`;
  } else {
    const ox = px + nx*22, oy = py + ny*22;
    s += `<path d="M${ox},${oy} L${px+tx*10},${py+ty*10}" />`;
    s += `<path d="M${ox},${oy} L${px},${py}" />`;
    s += `<path d="M${ox},${oy} L${px-tx*10},${py-ty*10}" />`;
    s += `<path d="M${ox-tx*6},${oy-ty*6} L${ox+tx*6},${oy+ty*6}" />`;
  }
  return s;
}

// ---------------------------------------------------------------- build svg
const out = [];
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif">`);
out.push(`<defs>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
    <feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#0F172A" flood-opacity="0.10"/>
  </filter>
  <marker id="dot" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="5" markerHeight="5"><circle cx="4" cy="4" r="3" fill="#64748B"/></marker>
</defs>`);
out.push(`<rect width="${W}" height="${H}" fill="${C.canvas}"/>`);
// very subtle grid dots
out.push(`<g opacity="0.35">`);
for (let x=100; x<W; x+=50) for (let y=200; y<H; y+=50) {
  if ((x/50 + y/50) % 3 === 0) out.push(`<circle cx="${x}" cy="${y}" r="1" fill="#CBD5E1"/>`);
}
out.push(`</g>`);

// title
out.push(`<g>
  <rect x="100" y="52" width="12" height="72" rx="6" fill="${C.work}"/>
  <text x="132" y="92" font-size="44" font-weight="800" fill="${C.ink}" letter-spacing="-0.5">ERD TỔNG — MN-QRONX</text>
  <text x="134" y="126" font-size="21" fill="${C.muted}">Sơ đồ thực thể – quan hệ đầy đủ từ <tspan font-family="Consolas, monospace" fill="${C.ink}">backend/prisma/schema.prisma</tspan> · PostgreSQL · 34 model · 39 khóa ngoại + 2 tham chiếu logic</text>
  <g transform="translate(6120,58)">
    <rect x="0" y="0" width="580" height="76" rx="14" fill="#0F172A"/>
    <text x="24" y="32" font-size="18" font-weight="700" fill="#FFFFFF">MN-QRONX</text>
    <text x="24" y="57" font-size="15" fill="#CBD5E1">Task &amp; Calendar Platform · 2026</text>
    <circle cx="540" cy="24" r="5" fill="#22C55E"/>
    <text x="552" y="29" font-size="12" fill="#86EFAC">SCHEMA</text>
  </g>
</g>`);

// panels
for (const p of PANELS) {
  const d = DOMAIN[p.id];
  const count = Object.values(T).filter(t => t.domain === p.id).length;
  out.push(`<g>
    <rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="24" fill="${d.color}" fill-opacity="0.045" stroke="${d.color}" stroke-opacity="0.28" stroke-width="1.6"/>
    <rect x="${p.x+22}" y="${p.y+22}" width="${730}" height="44" rx="22" fill="${d.color}"/>
    <text x="${p.x+44}" y="${p.y+50}" font-size="20" font-weight="800" fill="#FFFFFF" letter-spacing="0.4">${esc(d.name)}</text>
    <rect x="${p.x+590}" y="${p.y+30}" width="96" height="28" rx="14" fill="#FFFFFF" fill-opacity="0.22"/>
    <text x="${p.x+638}" y="${p.y+49}" font-size="15" font-weight="700" fill="#FFFFFF" text-anchor="middle">${count} bảng</text>
  </g>`);
}

// notes
for (const n of NOTES) {
  const pal = n.kind === 'warn'
    ? { bg:'#FEF3C7', bd:'#F59E0B', ti:'#92400E', tx:'#78350F', ic:'!' }
    : n.kind === 'note'
    ? { bg:'#FFFFFF', bd:'#CBD5E1', ti:'#0F172A', tx:'#475569', ic:'i' }
    : { bg:'#FFFFFF', bd:'#94A3B8', ti:'#0F172A', tx:'#475569', ic:'i' };
  out.push(`<g>
    <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="16" fill="${pal.bg}" stroke="${pal.bd}" stroke-width="1.6" filter="url(#shadow)"/>
    <rect x="${n.x}" y="${n.y}" width="6" height="${n.h}" rx="3" fill="${pal.bd}"/>
    <circle cx="${n.x+34}" cy="${n.y+34}" r="12" fill="${pal.bd}"/>
    <text x="${n.x+34}" y="${n.y+39}" font-size="15" font-weight="800" fill="#FFFFFF" text-anchor="middle">${pal.ic}</text>
    <text x="${n.x+56}" y="${n.y+40}" font-size="18" font-weight="800" fill="${pal.ti}">${esc(n.title)}</text>
    ${n.lines.map((l,i)=>`<text x="${n.x+26}" y="${n.y+76+i*29}" font-size="16.5" fill="${pal.tx}">${esc(l)}</text>`).join('')}
  </g>`);
}

// edges (under tables)
const routed = [];
for (const e of E) {
  const pts = route(e);
  if (pts) routed.push({ e, pts: simplify(straighten(pts)) });
}
for (const { e, pts } of routed) {
  const color = DOMAIN[T[e.child].domain].color;
  const dash = e.logical ? ' stroke-dasharray="10 7"' : '';
  const w = e.logical ? 1.9 : 2.2;
  out.push(`<path d="${rounded(pts,18)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="${e.logical?0.52:0.66}"${dash}/>`);
}
// crow feet
for (const { e, pts } of routed) {
  const color = DOMAIN[T[e.child].domain].color;
  const child = T[e.child], parent = T[e.parent];
  const [cx,cy] = sidePoint(child, e.from);
  const [px,py] = sidePoint(parent, e.to);
  const childKind = e.one ? 'one' : 'many';
  out.push(`<g stroke="${color}" stroke-width="2.1" fill="none" stroke-linecap="round" opacity="0.88">
    ${marker(cx, cy, e.from[0], childKind)}
    ${marker(px, py, e.to[0], 'one')}
  </g>`);
}


// ---- collision report (debug)
for (const {e,pts} of routed) {
  const hits=new Set();
  for (let i=0;i<pts.length-1;i++) {
    const [x1,y1]=pts[i],[x2,y2]=pts[i+1];
    const len=Math.hypot(x2-x1,y2-y1), n=Math.max(1,Math.floor(len/6));
    for (let k=1;k<n;k++) {
      const x=x1+(x2-x1)*k/n, y=y1+(y2-y1)*k/n;
      for (const [nm,t] of Object.entries(T)) {
        if (nm===e.child||nm===e.parent) {
          // ignore the first/last 45px near own ports
          const d1=Math.hypot(x-pts[0][0],y-pts[0][1]);
          const d2=Math.hypot(x-pts[pts.length-1][0],y-pts[pts.length-1][1]);
          if (d1<55||d2<55) continue;
        }
        if (x>t.x+2&&x<t.x+t.w-2&&y>t.y+2&&y<t.y+t.h-2) hits.add(nm);
      }
      for (const nn of NOTES) if (x>nn.x+2&&x<nn.x+nn.w-2&&y>nn.y+2&&y<nn.y+nn.h-2) hits.add('NOTE:'+nn.title);
    }
  }
  if (hits.size) console.log('HIT',e.id,[...hits].join(','));
}
// special labels (drawn on top of lines, after tables)
const labels = [
  { e:'email-logical', text:'khớp email · không FK', pos:[950,1200] },
  { e:'task-repeat', text:'việc lặp lại kế tiếp' },
];
const labelOut = [];
for (const lab of labels) {
  const r = routed.find(x => x.e.id === lab.e);
  if (!r) continue;
  const pts = r.pts;
  let mx, my;
  if (lab.pos) { [mx,my] = lab.pos; }
  else {
    let best=null;
    for (let i=0;i<pts.length-1;i++) {
      const l = Math.hypot(pts[i+1][0]-pts[i][0], pts[i+1][1]-pts[i][1]);
      if (!best || l>best.l) best={l, i};
    }
    if (!best) continue;
    const a=pts[best.i], b=pts[best.i+1];
    mx=(a[0]+b[0])/2; my=(a[1]+b[1])/2;
  }
  const tw = lab.text.length * 9.6 + 28;
  labelOut.push(`<g>
    <rect x="${mx-tw/2}" y="${my-17}" width="${tw}" height="32" rx="16" fill="#FFFFFF" stroke="${DOMAIN[T[r.e.child].domain].color}" stroke-opacity="0.40"/>
    <text x="${mx}" y="${my+5}" font-size="15" fill="${C.muted}" text-anchor="middle">${esc(lab.text)}</text>
  </g>`);
}

// tables
for (const t of Object.values(T)) {
  const d = DOMAIN[t.domain];
  out.push(`<g filter="url(#shadow)">`);
  out.push(`<rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="14" fill="${C.paper}" stroke="${d.color}" stroke-opacity="0.55" stroke-width="1.4"/>`);
  out.push(`<path d="M${t.x},${t.y+14} Q${t.x},${t.y} ${t.x+14},${t.y} L${t.x+t.w-14},${t.y} Q${t.x+t.w},${t.y} ${t.x+t.w},${t.y+14} L${t.x+t.w},${t.y+HEADER} L${t.x},${t.y+HEADER} Z" fill="${d.color}"/>`);
  out.push(`<text x="${t.x+18}" y="${t.y+29}" font-size="24" font-weight="800" fill="#FFFFFF" letter-spacing="0.2">${esc(tName(t))}</text>`);
  out.push(`<text x="${t.x+18}" y="${t.y+50}" font-size="13.5" font-family="Consolas, monospace" fill="#FFFFFF" fill-opacity="0.72">${esc(t.table)}</text>`);
  out.push(`<text x="${t.x+t.w-18}" y="${t.y+50}" font-size="13" font-weight="700" fill="#FFFFFF" fill-opacity="0.68" text-anchor="end">${t.fields.length} cột chính</text>`);
  out.push(`</g>`);

  t.fields.forEach(([name,type,key], i) => {
    const y = t.y + HEADER + i*ROW;
    if (i>0) out.push(`<line x1="${t.x+1}" y1="${y}" x2="${t.x+t.w-1}" y2="${y}" stroke="#E2E8F0" stroke-width="1"/>`);
    const nullable = type.endsWith('?');
    const typ = type.replace(/\?$/,'');
    const keyText = key.replace('LOGIC','');
    if (keyText) {
      const col = keyText.includes('PK') ? '#0F172A' : keyText.includes('FK') ? d.color : '#64748B';
      const bg = keyText.includes('PK') ? '#0F172A' : '#FFFFFF';
      const w = keyText.length > 3 ? 62 : 42;
      out.push(`<rect x="${t.x+14}" y="${y+7}" width="${w}" height="20" rx="6" fill="${bg}" stroke="${col}" stroke-width="1.2"/>`);
      out.push(`<text x="${t.x+14+w/2}" y="${y+22}" font-size="12" font-weight="800" fill="${keyText.includes('PK')?'#FFFFFF':col}" text-anchor="middle">${esc(keyText)}</text>`);
    }
    out.push(`<text x="${t.x+86}" y="${y+23}" font-size="19.5" font-weight="600" fill="${C.ink}" font-family="Consolas, monospace">${esc(name)}${nullable?'<tspan fill="#94A3B8" font-size="16">?</tspan>':''}</text>`);
    out.push(`<text x="${t.x+t.w-16}" y="${y+23}" font-size="15.5" fill="${C.faint}" text-anchor="end" font-family="Consolas, monospace">${esc(typ)}</text>`);
  });
}

// labels must sit above the table cards
out.push(...labelOut);

function tName(t) { return t._name === 'User' ? 'User (trung tâm)' : t._name; }

// legend
{
  const x=4580, y=3720, w=2120, h=520;
  out.push(`<g filter="url(#shadow)">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="20" fill="#FFFFFF" stroke="#CBD5E1"/>
    <text x="${x+30}" y="${y+44}" font-size="22" font-weight="800" fill="${C.ink}">CHÚ THÍCH</text>
    <line x1="${x+30}" y1="${y+58}" x2="${x+w-30}" y2="${y+58}" stroke="#E2E8F0"/>
  </g>`);
  const items = [
    ['PK', 'Khóa chính', '#0F172A'],
    ['FK', 'Khóa ngoại', C.work],
    ['UK', 'Duy nhất', '#64748B'],
  ];
  items.forEach(([k,label,col],i)=>{
    const ix=x+34+i*190;
    const bg = k==='PK'?'#0F172A':'#FFFFFF';
    out.push(`<rect x="${ix}" y="${y+80}" width="46" height="22" rx="6" fill="${bg}" stroke="${col}" stroke-width="1.2"/>`);
    out.push(`<text x="${ix+23}" y="${y+96}" font-size="12.5" font-weight="800" fill="${k==='PK'?'#FFFFFF':col}" text-anchor="middle">${k}</text>`);
    out.push(`<text x="${ix+56}" y="${y+97}" font-size="16" fill="${C.muted}">${label}</text>`);
  });
  // cardinality samples
  const sy = y+150;
  out.push(`<line x1="${x+50}" y1="${sy}" x2="${x+210}" y2="${sy}" stroke="${C.muted}" stroke-width="2.2"/>`);
  out.push(`<g stroke="${C.muted}" stroke-width="2.2"><path d="M${x+50-8},${sy-8} L${x+50+8},${sy+8}"/></g>`);
  out.push(`<g stroke="${C.muted}" stroke-width="2.2" fill="none"><path d="M${x+210-22},${sy} L${x+210-10},${sy-9} M${x+210-22},${sy} L${x+210},${sy} M${x+210-22},${sy} L${x+210-10},${sy+9}"/></g>`);
  out.push(`<text x="${x+230}" y="${sy+6}" font-size="16" fill="${C.muted}">một — nhiều (1 : N)</text>`);
  out.push(`<line x1="${x+540}" y1="${sy}" x2="${x+660}" y2="${sy}" stroke="${C.muted}" stroke-width="2.2"/>`);
  out.push(`<g stroke="${C.muted}" stroke-width="2.2"><path d="M${x+540-8},${sy-8} L${x+540+8},${sy+8}"/><path d="M${x+660-8},${sy-8} L${x+660+8},${sy+8}"/></g>`);
  out.push(`<text x="${x+680}" y="${sy+6}" font-size="16" fill="${C.muted}">một — một (1 : 1)</text>`);
  out.push(`<line x1="${x+1120}" y1="${sy}" x2="${x+1280}" y2="${sy}" stroke="${C.muted}" stroke-width="2.2" stroke-dasharray="10 7"/>`);
  out.push(`<text x="${x+1296}" y="${sy+6}" font-size="16" fill="${C.muted}">tham chiếu logic, không FK</text>`);

  // domain swatches
  const doms = Object.values(DOMAIN);
  doms.forEach((d,i)=>{
    const dx = x+34 + (i%4)*510, dy = y+195 + Math.floor(i/4)*44;
    out.push(`<rect x="${dx}" y="${dy}" width="18" height="18" rx="4" fill="${d.color}"/>`);
    out.push(`<text x="${dx+28}" y="${dy+15}" font-size="15.5" fill="${C.ink}">${esc(d.name)}</text>`);
  });
  out.push(`<text x="${x+34}" y="${y+330}" font-size="16" fill="${C.muted}">Sơ đồ hiển thị cột khóa và cột nghiệp vụ chính; không liệt kê toàn bộ cột.</text>`);
  out.push(`<text x="${x+34}" y="${y+360}" font-size="16" fill="${C.muted}">39 FK thật + 2 tham chiếu logic; 5 bảng không có FK: Role, EmailVerificationCode,</text>`);
  out.push(`<text x="${x+34}" y="${y+386}" font-size="16" fill="${C.muted}">AppSetting, BillingEvent, BillingSetting (2 bảng cấu hình độc lập).</text>`);
  out.push(`<text x="${x+34}" y="${y+428}" font-size="15" fill="${C.faint}">Nguồn: backend/prisma/schema.prisma · PostgreSQL (Prisma ORM)</text>`);
  out.push(`<text x="${x+34}" y="${y+456}" font-size="15" fill="${C.faint}">Bản vẽ tổng thể — dùng zoom khi xem trên màn hình.</text>`);
}

// footer accent
out.push(`<g opacity="0.9">
  <rect x="100" y="4438" width="6600" height="2" fill="#CBD5E1"/>
  <text x="100" y="4478" font-size="15" fill="${C.faint}">MN-Qronx · ERD tổng · 34 model · 39 FK thật + 2 quan hệ logic</text>
  <text x="6700" y="4478" font-size="15" fill="${C.faint}" text-anchor="end">Đọc từ trái sang phải: Tài khoản → Công việc → Lịch/Thông báo → Thanh toán</text>
</g>`);

out.push(`</svg>`);

const svg = out.join('\n');
const svgPrint = svg.replace(/ filter="url\(#shadow\)"/g, '');
const wrap = body => `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<style>
html,body{margin:0;padding:0;background:#F8FAFC}
svg{display:block;width:${W}px;height:${H}px}
@page{size:841mm 569mm;margin:0}
@media print{svg{width:841mm;height:569mm}}
</style>
</head><body>${body}</body></html>`;
fs.writeFileSync(path.join(OUT, 'erd-tong.svg'), svg, 'utf8');
fs.writeFileSync(path.join(OUT, 'erd-tong.html'), wrap(svg), 'utf8');
fs.writeFileSync(path.join(OUT, 'erd-tong-print.html'), wrap(svgPrint), 'utf8');
console.log('wrote SVG/HTML');
