export type ThemeMode = 'system' | 'light' | 'dark';

export interface ThemeColors {
  background: string;
  surface: string;
  subtle: string;
  text: string;
  muted: string;
  border: string;
  primary: string;
  primarySoft: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  bubbleMine: string;
  bubbleMineText: string;
  bubbleOther: string;
  bubbleOtherText: string;
  unreadBanner: string;
}

export const LIGHT_COLORS: ThemeColors = {
  background: '#F5F7FA',
  surface: '#FFFFFF',
  subtle: '#EFF3F8',
  text: '#182230',
  muted: '#64748B',
  border: '#E2E8F0',
  primary: '#2563EB',
  primarySoft: '#EFF6FF',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',
  success: '#16A34A',
  successSoft: '#F0FDF4',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  bubbleMine: '#E1ECFC',
  bubbleMineText: '#182230',
  bubbleOther: '#FFFFFF',
  bubbleOtherText: '#182230',
  unreadBanner: '#EFF6FF',
};

export const DARK_COLORS: ThemeColors = {
  background: '#14171D',
  surface: '#1C2028',
  subtle: '#252A35',
  text: '#F1F5F9',
  muted: '#94A3B8',
  border: '#2E3440',
  primary: '#3B82F6',
  primarySoft: '#1E293B',
  danger: '#EF4444',
  dangerSoft: '#3B1818',
  success: '#22C55E',
  successSoft: '#143321',
  warning: '#F59E0B',
  warningSoft: '#33240B',
  bubbleMine: '#1E3A5F',
  bubbleMineText: '#F1F5F9',
  bubbleOther: '#20242C',
  bubbleOtherText: '#F1F5F9',
  unreadBanner: '#1E293B',
};
