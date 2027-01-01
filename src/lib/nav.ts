import { LayoutGrid, Users, Building2, ClipboardCheck, CalendarDays, Tent, ListChecks, FileText, Droplet,
  Info, Contact, Award, ChartColumn, Bell, Settings, Activity } from 'lucide-react'
import type { Role } from './auth'

const all: Role[] = ['admin', 'po', 'apo', 'vs', 'volunteer']
const staff: Role[] = ['admin', 'po', 'apo', 'vs']
export const nav = [
  { path: '/', label: 'Dashboard', icon: LayoutGrid, roles: all, phase: 1 },
  { path: '/volunteers', label: 'Volunteers', icon: Users, roles: staff, phase: 0 },
  { path: '/units', label: 'NSS Units', icon: Building2, roles: staff, phase: 0 },
  { path: '/attendance', label: 'Attendance', icon: ClipboardCheck, roles: all, phase: 3 },
  { path: '/my-activity', label: 'My Activity', icon: Activity, roles: ['vs', 'volunteer'], phase: 3 },
  { path: '/account-settings', label: 'Account Settings', icon: Settings, roles: ['vs', 'volunteer'], phase: 3 },
  { path: '/events', label: 'Events', icon: CalendarDays, roles: all, phase: 3 },
  { path: '/camps', label: 'Camps', icon: Tent, roles: all, phase: 3 },
  { path: '/tasks', label: 'Tasks', icon: ListChecks, roles: all, phase: 3 },
  { path: '/reports', label: 'Reports', icon: FileText, roles: all, phase: 0 },
  { path: '/rudhir-sena', label: 'Rudhira Sena', icon: Droplet, roles: all, phase: 5 },
  { path: '/about', label: 'About NSS', icon: Info, roles: all, phase: 5 },
  { path: '/directory', label: 'PO / APO / VS Directory', icon: Contact, roles: all, phase: 0 },
  { path: '/certificates', label: 'Certificates', icon: Award, roles: all, phase: 5 },
  { path: '/analytics', label: 'Analytics', icon: ChartColumn, roles: staff, phase: 6 },
  { path: '/notifications', label: 'Notifications', icon: Bell, roles: all, phase: 5 },
  { path: '/settings', label: 'Settings', icon: Settings, roles: ['admin'] as Role[], phase: 6 },
]
export const roleLabel: Record<Role, string> = { admin: 'Admin', po: 'Programme Officer', apo: 'Assistant Programme Officer', vs: 'Volunteer Secretary', volunteer: 'Volunteer' }
