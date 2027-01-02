import male1 from '../assets/avatars/male-1.jpg';
import male2 from '../assets/avatars/male-2.jpg';
import male3 from '../assets/avatars/male-3.jpg';
import female1 from '../assets/avatars/female-1.jpg';
import female2 from '../assets/avatars/female-2.jpg';
import female3 from '../assets/avatars/female-3.jpg';

export interface ProfileAvatar {
  id: string;
  label: string;
  group: 'Male' | 'Female';
  src: string;
}

export const PROFILE_AVATARS: ProfileAvatar[] = [
  { id: 'male-1', label: 'Shadow Blade', group: 'Male', src: male1 },
  { id: 'male-2', label: 'Night Beat', group: 'Male', src: male2 },
  { id: 'male-3', label: 'Amber Gaze', group: 'Male', src: male3 },
  { id: 'female-1', label: 'Violet Star', group: 'Female', src: female1 },
  { id: 'female-2', label: 'Neko Glow', group: 'Female', src: female2 },
  { id: 'female-3', label: 'Crimson Ribbon', group: 'Female', src: female3 },
];

export function getAvatarUrl(avatarId?: string | null): string | null {
  if (!avatarId) return null;
  const found = PROFILE_AVATARS.find((a) => a.id === avatarId);
  return found ? found.src : null;
}
