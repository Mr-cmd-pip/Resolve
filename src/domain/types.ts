export type Status = 'new' | 'assigned' | 'in_progress' | 'on_hold' | 'resolved' | 'closed' | 'cancelled'
export type Priority = 'P1' | 'P2' | 'P3' | 'P4' | 'P5'
export type Level = 1 | 2 | 3 // 1 = high, 3 = low (impact and urgency)
export type Role = 'requester' | 'agent' | 'group_manager' | 'admin' | 'knowledge_manager'
