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
  background: '#F8F9FB',
  surface: '#FFFFFF',
  subtle: '#F1F3F5',
  text: '#18181B',
  muted: '#71717A',
  border: '#E4E4E7',
  primary: '#2563EB',
  primarySoft: '#EFF6FF',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',
  success: '#16A34A',
  successSoft: '#F0FDF4',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  bubbleMine: '#2563EB',
  bubbleMineText: '#FFFFFF',
  bubbleOther: '#FFFFFF',
  bubbleOtherText: '#18181B',
  unreadBanner: '#EFF6FF',
};

export const DARK_COLORS: ThemeColors = {
  background: '#181A1F',
  surface: '#20232A',
  subtle: '#262A33',
  text: '#F4F4F5',
  muted: '#A1A1AA',
  border: '#2E333E',
  primary: '#3B82F6',
  primarySoft: '#1E293B',
  danger: '#EF4444',
  dangerSoft: '#3B1818',
  success: '#22C55E',
  successSoft: '#143321',
  warning: '#F59E0B',
  warningSoft: '#33240B',
  bubbleMine: '#2563EB',
  bubbleMineText: '#FFFFFF',
  bubbleOther: '#262A33',
  bubbleOtherText: '#F4F4F5',
  unreadBanner: '#1E293B',
};
