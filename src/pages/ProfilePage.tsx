import {
  AlertCircle,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Flag,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Music2,
  Pencil,
  ShieldCheck,
  Sparkles,
  UserMinus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { CountrySelector } from '../components/CountrySelector.tsx';
import { PostCard } from '../components/PostCard.tsx';
import { ProfileCompletionCard } from '../components/ProfileCompletionCard.tsx';
import { ReportModal } from '../components/ReportModal.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import {
  cmToFeetInches,
  feetInchesToCm,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  HOBBY_OPTIONS,
  LIFESTYLE_OPTIONS,
  MUSIC_GENRE_OPTIONS,
  type HeightUnit,
  type ProfileCompletionFieldKey,
} from '../constants/profileOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { isSafeMediaUrl } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService } from '../services/data/index.ts';
import type { FollowRequestItem, PostItem, UserProfile } from '../types/index.ts';
import { computeProfileCompletion } from '../utils/profileCompletion.ts';

const USERNAME_FORMAT_RE = /^[a-z0-9_]{3,24}$/;
type UsernameAvailabilityState = 'idle' | 'same' | 'invalid' | 'checking' | 'available' | 'taken' | 'error';

function toggleSelection(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((v) => v !== item) : [...list, item];
}

export function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { user: currentUser, health, updateLocalUser, getAuthProviderIds, reauthenticateUser } = useAuth();
  const { onlineUsers } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isSelf, setIsSelf] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followReqStatus, setFollowReqStatus] = useState<'none' | 'pending'>('none');
  const [isBlockedByMe, setIsBlockedByMe] = useState(false);
  const [hasBlockedMe, setHasBlockedMe] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [tab, setTab] = useState<'posts' | 'reposts'>('posts');
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [usernameAvailability, setUsernameAvailability] = useState<UsernameAvailabilityState>('idle');
  const [usernameAvailMsg, setUsernameAvailMsg] = useState('');
  const [editReauthPassword, setEditReauthPassword] = useState('');
  const [editError, setEditError] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editInterests, setEditInterests] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const [editHobbies, setEditHobbies] = useState<string[]>([]);
  const [editMusicTaste, setEditMusicTaste] = useState<string[]>([]);
  const [editHeightUnit, setEditHeightUnit] = useState<HeightUnit>('cm');
  const [editHeightCm, setEditHeightCm] = useState('');
  const [editHeightFeet, setEditHeightFeet] = useState('');
  const [editHeightInches, setEditHeightInches] = useState('');
  const [editLifestyle, setEditLifestyle] = useState<string[]>([]);
  const [focusedField, setFocusedField] = useState<ProfileCompletionFieldKey | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);

  const [socialModal, setSocialModal] = useState<'followers' | 'following' | 'requests' | null>(null);
  const [socialList, setSocialList] = useState<UserProfile[]>([]);
  const [requestsList, setRequestsList] = useState<FollowRequestItem[]>([]);
  const [loadingSocial, setLoadingSocial] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const fieldRefs = useRef<Record<ProfileCompletionFieldKey, HTMLDivElement | null>>({
    country: null,
    hobbies: null,
    musicTaste: null,
    height: null,
    lifestyle: null,
  });

  const loadProfile = useCallback(async () => {
    if (!username) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await dataService.getProfileByUsername(username, currentUser?.id);
      setProfile(res.user);
      setIsSelf(res.isSelf);
      setIsFollowing(res.isFollowing);
      setFollowReqStatus(res.followRequestStatus || 'none');
      setIsBlockedByMe(Boolean(res.isBlockedByMe));
      setHasBlockedMe(Boolean(res.hasBlockedMe));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Profile not found.');
    } finally {
      setLoading(false);
    }
  }, [username, currentUser?.id]);

  const loadPosts = useCallback(async () => {
    if (!username) {
      setPosts([]);
      return;
    }
    setLoadingPosts(true);
    try {
      const list = await dataService.getUserPosts(username, tab, currentUser?.id);
      setPosts(list);
    } catch {
      setPosts([]);
    } finally {
      setLoadingPosts(false);
    }
  }, [username, tab, currentUser?.id]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  const openSocialModal = async (kind: 'followers' | 'following' | 'requests') => {
    if (!profile) return;
    setSocialModal(kind);
    setLoadingSocial(true);
    try {
      if (kind === 'followers' && dataService.getFollowers) {
        setSocialList(await dataService.getFollowers(profile.id));
      } else if (kind === 'following' && dataService.getFollowing) {
        setSocialList(await dataService.getFollowing(profile.id));
      } else if (kind === 'requests' && dataService.getFollowRequests) {
        setRequestsList(await dataService.getFollowRequests(profile.id));
      }
    } catch {
      setSocialList([]);
      setRequestsList([]);
    } finally {
      setLoadingSocial(false);
    }
  };

  const handleRemoveFollower = async (followerId: string) => {
    if (!currentUser || !dataService.removeFollower) return;
    try {
      const count = await dataService.removeFollower(currentUser.id, followerId);
      setSocialList((prev) => prev.filter((u) => u.id !== followerId));
      setProfile((prev) => (prev ? { ...prev, followersCount: count } : prev));
      showToast('Follower removed', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to remove follower.', 'error');
    }
  };

  const handleRespondRequest = async (req: FollowRequestItem, action: 'accept' | 'reject') => {
    if (!currentUser || !dataService.respondToFollowRequest) return;
    try {
      await dataService.respondToFollowRequest(currentUser, req.fromId, action);
      setRequestsList((prev) => prev.filter((r) => r.id !== req.id));
      if (action === 'accept') {
        setProfile((prev) => (prev ? { ...prev, followersCount: prev.followersCount + 1 } : prev));
      }
      showToast(action === 'accept' ? `Accepted @${req.fromUsername}` : 'Request declined', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update request.', 'error');
    }
  };

  const completion = useMemo(() => computeProfileCompletion(profile), [profile]);

  const usesPasswordAuth = useMemo(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return true;
    return getAuthProviderIds().includes('password');
  }, [getAuthProviderIds, editOpen]);

  const normalizedEditUsername = editUsername.trim().toLowerCase();
  const currentProfileUsername = (profile?.username || '').toLowerCase();
  const isUsernameChanged = Boolean(normalizedEditUsername && normalizedEditUsername !== currentProfileUsername);

  const openEditModal = useCallback(
    (focus?: ProfileCompletionFieldKey) => {
      if (!profile) return;
      setEditDisplayName(profile.displayName);
      setEditUsername(profile.username);
      setUsernameAvailability('same');
      setUsernameAvailMsg('');
      setEditReauthPassword('');
      setEditError('');
      setEditBio(profile.bio || '');
      setEditLocation(profile.location || '');
      setEditInterests((profile.interests || []).join(', '));
      setEditCountry(profile.country || '');
      setEditHobbies(profile.hobbies || []);
      setEditMusicTaste(profile.musicTaste || []);
      const unit: HeightUnit = profile.heightUnit === 'ft_in' ? 'ft_in' : 'cm';
      setEditHeightUnit(unit);
      if (profile.heightCm && profile.heightCm >= HEIGHT_MIN_CM && profile.heightCm <= HEIGHT_MAX_CM) {
        setEditHeightCm(String(Math.round(profile.heightCm)));
        const conv = cmToFeetInches(profile.heightCm);
        setEditHeightFeet(String(conv.feet));
        setEditHeightInches(String(conv.inches));
      } else {
        setEditHeightCm('');
        setEditHeightFeet('');
        setEditHeightInches('');
      }
      setEditLifestyle(profile.lifestylePreferences || []);
      setFocusedField(focus || null);
      setEditOpen(true);

      if (focus) {
        window.setTimeout(() => {
          fieldRefs.current[focus]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 120);
      }
    },
    [profile]
  );

  // Close Edit Profile modal on Escape when idle
  useEffect(() => {
    if (!editOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingProfile) setEditOpen(false);
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [editOpen, savingProfile]);

  // Real-time username availability check inside Edit Profile
  useEffect(() => {
    if (!editOpen || !profile) return;
    setEditError('');

    if (!normalizedEditUsername) {
      setUsernameAvailability('invalid');
      setUsernameAvailMsg('Username is required.');
      return;
    }
    if (normalizedEditUsername === currentProfileUsername) {
      setUsernameAvailability('same');
      setUsernameAvailMsg('');
      return;
    }
    if (normalizedEditUsername.length < 3 || normalizedEditUsername.length > 24) {
      setUsernameAvailability('invalid');
      setUsernameAvailMsg('Username must be 3 to 24 characters long.');
      return;
    }
    if (!USERNAME_FORMAT_RE.test(normalizedEditUsername)) {
      setUsernameAvailability('invalid');
      setUsernameAvailMsg('Use only lowercase letters, numbers, and underscores (_).');
      return;
    }

    if (!dataService.isUsernameAvailable) {
      setUsernameAvailability('available');
      setUsernameAvailMsg('Format is valid. Availability will be checked when saving.');
      return;
    }

    let active = true;
    setUsernameAvailability('checking');
    setUsernameAvailMsg('Checking availability...');
    const timer = window.setTimeout(async () => {
      try {
        const res = await dataService.isUsernameAvailable!(normalizedEditUsername);
        if (!active) return;
        if (res.error) {
          setUsernameAvailability('error');
          setUsernameAvailMsg(res.error);
        } else if (res.available) {
          setUsernameAvailability('available');
          setUsernameAvailMsg(`@${normalizedEditUsername} is available`);
        } else {
          setUsernameAvailability('taken');
          setUsernameAvailMsg(`@${normalizedEditUsername} is already taken`);
        }
      } catch {
        if (!active) return;
        setUsernameAvailability('error');
        setUsernameAvailMsg('Could not check availability right now.');
      }
    }, 320);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [editOpen, profile, normalizedEditUsername, currentProfileUsername]);

  // Open Edit Profile modal automatically when navigated from UnlockFiltersModal (?edit=profile&focus=...)
  useEffect(() => {
    if (!profile || !isSelf) return;
    if (searchParams.get('edit') === 'profile') {
      const rawFocus = searchParams.get('focus') as ProfileCompletionFieldKey | null;
      const validFocus: ProfileCompletionFieldKey | undefined =
        rawFocus && ['country', 'hobbies', 'musicTaste', 'height', 'lifestyle'].includes(rawFocus)
          ? rawFocus
          : undefined;
      openEditModal(validFocus);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('edit');
      nextParams.delete('focus');
      setSearchParams(nextParams, { replace: true });
    }
  }, [profile, isSelf, searchParams, setSearchParams, openEditModal]);

  const handleHeightUnitSwitch = (nextUnit: HeightUnit) => {
    if (nextUnit === editHeightUnit) return;
    if (nextUnit === 'ft_in') {
      const parsedCm = Number(editHeightCm);
      if (Number.isFinite(parsedCm) && parsedCm >= HEIGHT_MIN_CM && parsedCm <= HEIGHT_MAX_CM) {
        const { feet, inches } = cmToFeetInches(parsedCm);
        setEditHeightFeet(String(feet));
        setEditHeightInches(String(inches));
      }
    } else {
      const ft = Number(editHeightFeet);
      const inch = Number(editHeightInches || 0);
      if (Number.isFinite(ft) && ft > 0) {
        setEditHeightCm(String(feetInchesToCm(ft, Number.isFinite(inch) ? inch : 0)));
      }
    }
    setEditHeightUnit(nextUnit);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentUser || !profile) return;
    setEditError('');

    if (!normalizedEditUsername) {
      setEditError('Username cannot be empty.');
      return;
    }
    if (!USERNAME_FORMAT_RE.test(normalizedEditUsername)) {
      setEditError('Username must be 3–24 characters using lowercase letters, numbers, or underscores.');
      return;
    }
    if (isUsernameChanged) {
      if (usernameAvailability !== 'available') {
        setEditError('Please choose an available username before saving.');
        return;
      }
      if (usesPasswordAuth && !editReauthPassword.trim()) {
        setEditError('Enter your current password to confirm your username change.');
        return;
      }
    }

    let computedHeightCm: number | null = null;
    if (editHeightUnit === 'cm') {
      if (editHeightCm.trim() !== '') {
        const val = Math.round(Number(editHeightCm));
        if (!Number.isFinite(val) || val < HEIGHT_MIN_CM || val > HEIGHT_MAX_CM) {
          const msg = `Height must be between ${HEIGHT_MIN_CM} and ${HEIGHT_MAX_CM} cm.`;
          setEditError(msg);
          showToast(msg, 'error');
          return;
        }
        computedHeightCm = val;
      }
    } else if (editHeightFeet.trim() !== '' || editHeightInches.trim() !== '') {
      const ft = Number(editHeightFeet || 0);
      const inch = Number(editHeightInches || 0);
      if (!Number.isFinite(ft) || !Number.isFinite(inch) || ft < 3 || ft > 8 || inch < 0 || inch > 11) {
        const msg = 'Enter a valid height between 3\'0" and 8\'11".';
        setEditError(msg);
        showToast(msg, 'error');
        return;
      }
      computedHeightCm = feetInchesToCm(ft, inch);
    }

    setSavingProfile(true);
    let latestUsername = profile.username;
    try {
      if (isUsernameChanged) {
        if (!dataService.changeUsername) {
          throw new Error('Username editing is unavailable right now.');
        }
        await reauthenticateUser(usesPasswordAuth ? { password: editReauthPassword } : undefined);
        const usernameRes = await dataService.changeUsername(
          currentUser.id,
          profile.username,
          normalizedEditUsername
        );
        latestUsername = usernameRes.user.username;
        setProfile((prev) => (prev ? { ...prev, username: latestUsername } : usernameRes.user));
        updateLocalUser(usernameRes.user);
      }

      const interests = editInterests
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 8);
      const updated = await dataService.updateProfile(currentUser.id, {
        displayName: editDisplayName.trim(),
        bio: editBio.trim(),
        location: editLocation.trim() || editCountry.trim(),
        interests,
        country: editCountry.trim(),
        hobbies: editHobbies,
        musicTaste: editMusicTaste,
        heightCm: computedHeightCm,
        heightUnit: editHeightUnit,
        lifestylePreferences: editLifestyle,
      });
      const finalUser: UserProfile = { ...updated, username: latestUsername };
      setProfile(finalUser);
      updateLocalUser(finalUser);
      setEditReauthPassword('');
      setEditError('');
      setEditOpen(false);
      setFocusedField(null);

      const nextCompletion = computeProfileCompletion(finalUser);
      if (isUsernameChanged) {
        showToast(`Profile saved — username updated to @${finalUser.username}`, 'success');
        navigate(`/profile/${finalUser.username}`, { replace: true });
      } else {
        showToast(
          nextCompletion.isComplete
            ? 'Profile 100% complete — Clikzy Filters unlocked!'
            : `Profile updated (${nextCompletion.percentage}% complete)`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save profile.';
      setEditError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentUser) return;
    setUploadingAvatar(true);
    try {
      const updated = await dataService.uploadAvatar(currentUser.id, file);
      setProfile(updated);
      updateLocalUser(updated);
      showToast('Profile picture updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to upload avatar.', 'error');
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentUser || !dataService.uploadCoverImage) return;
    setUploadingCover(true);
    try {
      const updated = await dataService.uploadCoverImage(currentUser.id, file);
      setProfile(updated);
      updateLocalUser(updated);
      showToast('Cover image updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to upload cover image.', 'error');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const handleToggleFollow = async () => {
    if (!currentUser) {
      navigate('/welcome');
      return;
    }
    if (!profile) return;
    try {
      const res = await dataService.toggleFollow(currentUser, profile.id, profile.isPrivate);
      setIsFollowing(res.isFollowing);
      setFollowReqStatus(res.requestStatus || 'none');
      setProfile((prev) => (prev ? { ...prev, followersCount: res.followersCount } : prev));
      showToast(
        res.requestStatus === 'pending'
          ? `Follow request sent to @${profile.username}`
          : res.isFollowing
            ? `Following @${profile.username}`
            : `Updated follow status`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update follow state.', 'error');
    }
  };

  const handleToggleBlock = async () => {
    if (!currentUser || !profile) return;
    try {
      if (isBlockedByMe && dataService.unblockUser) {
        await dataService.unblockUser(currentUser.id, profile.id);
        setIsBlockedByMe(false);
        showToast(`Unblocked @${profile.username}`, 'info');
      } else if (dataService.blockUser) {
        await dataService.blockUser(currentUser.id, profile.id);
        setIsBlockedByMe(true);
        setIsFollowing(false);
        setFollowReqStatus('none');
        showToast(`Blocked @${profile.username}`, 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update block state.', 'error');
    }
  };

  const handleMessageClick = () => {
    if (!currentUser) {
      navigate('/welcome');
      return;
    }
    if (!profile) return;
    navigate(`/messages?peer=${profile.id}`);
  };

  const liveOnline = profile ? onlineUsers.has(profile.id) || profile.isOnline : false;
  const hidePrivateContent = Boolean(
    profile && !isSelf && (isBlockedByMe || hasBlockedMe || (profile.isPrivate && !isFollowing))
  );

  return (
    <AppLayout>
      <div className="space-y-5">
        <SetupNotice />

        {loading ? (
          <div className="liquid-surface animate-pulse overflow-hidden rounded-3xl" aria-label="Loading profile">
            <div className="h-36 w-full bg-[var(--hover-bg)] sm:h-44" />
            <div className="p-6 space-y-4">
              <div className="-mt-14 h-20 w-20 rounded-full border-4 border-[var(--canvas)] bg-[var(--hover-bg)]" />
              <div className="h-5 w-40 rounded-full bg-[var(--hover-bg)]" />
              <div className="h-3.5 w-28 rounded-full bg-[var(--hover-bg)]" />
            </div>
          </div>
        ) : error || !profile ? (
          <div className="liquid-surface rounded-3xl p-10 text-center">
            <h1 className="font-display text-lg font-semibold text-[var(--text-primary)]">
              {health?.database !== 'connected' && health?.database !== 'firebase-active'
                ? 'Database unavailable'
                : 'Profile not found'}
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              {health?.database !== 'connected' && health?.database !== 'firebase-active'
                ? 'Check your cloud database connection and try again.'
                : error || 'This username does not exist.'}
            </p>
          </div>
        ) : (
          <>
            <section className="liquid-surface overflow-hidden rounded-3xl">
              {/* Cover Image Banner */}
              <div className="relative h-36 w-full bg-gradient-to-br from-[#0e1726] via-[#1a2c4d] to-[#0f243a] dark:from-[#121212] dark:via-[#181818] dark:to-[#0a0a0a] sm:h-44">
                {profile.coverImageUrl && isSafeMediaUrl(profile.coverImageUrl) && (
                  <img
                    src={profile.coverImageUrl}
                    alt="Profile cover"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-black/15" />
                {isSelf && (
                  <>
                    <input
                      ref={coverInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={handleCoverUpload}
                    />
                    <button
                      type="button"
                      onClick={() => coverInputRef.current?.click()}
                      disabled={uploadingCover}
                      className="absolute right-3 top-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/45 px-3.5 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-black/65 disabled:opacity-60"
                    >
                      {uploadingCover ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5" />
                      )}
                      {profile.coverImageUrl ? 'Change cover' : 'Add cover'}
                    </button>
                  </>
                )}
              </div>

              <div className="p-5 sm:p-7">
                <div className="-mt-14 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div className="relative w-fit">
                    <div className="rounded-full border-4 border-[var(--canvas)] bg-[var(--canvas)]">
                      <Avatar
                        src={profile.avatarUrl}
                        name={profile.displayName}
                        size="xl"
                        isOnline={liveOnline}
                        showPresence
                      />
                    </div>
                    {isSelf && (
                      <>
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={handleAvatarUpload}
                        />
                        <button
                          type="button"
                          onClick={() => avatarInputRef.current?.click()}
                          disabled={uploadingAvatar}
                          aria-label="Upload profile picture"
                          className="liquid-btn-primary absolute bottom-1 right-1 flex h-8 w-8 items-center justify-center rounded-full border-2 border-[var(--canvas)] disabled:opacity-60"
                        >
                          {uploadingAvatar ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Camera className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isSelf ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openSocialModal('requests')}
                          className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-medium"
                        >
                          Requests
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal()}
                          className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit profile
                        </button>
                      </>
                    ) : (
                      <>
                        {!isBlockedByMe && !hasBlockedMe && (
                          <>
                            <button
                              type="button"
                              onClick={handleToggleFollow}
                              className={`h-9 rounded-full px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                                isFollowing || followReqStatus === 'pending'
                                  ? 'liquid-btn-secondary'
                                  : 'liquid-btn-contrast'
                              }`}
                            >
                              {followReqStatus === 'pending'
                                ? 'Requested'
                                : isFollowing
                                  ? 'Following'
                                  : profile.isPrivate
                                    ? 'Request follow'
                                    : 'Follow'}
                            </button>
                            <button
                              type="button"
                              onClick={handleMessageClick}
                              className="liquid-btn-primary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              Message
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={handleToggleBlock}
                          aria-label={isBlockedByMe ? 'Unblock user' : 'Block user'}
                          title={isBlockedByMe ? 'Unblock' : 'Block'}
                          className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium hover:text-[var(--danger)]"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          {isBlockedByMe ? 'Unblock' : 'Block'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportOpen(true)}
                          aria-label="Report user"
                          title="Report"
                          className="liquid-btn-secondary flex h-9 w-9 items-center justify-center rounded-full hover:text-[var(--danger)]"
                        >
                          <Flag className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                      {profile.displayName}
                      {typeof profile.age === 'number' && (
                        <span className="ml-2 text-xl font-normal text-[var(--text-secondary)] tabular-nums">
                          {profile.age}
                        </span>
                      )}
                    </h1>
                    {profile.isPrivate && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                        <Lock className="h-2.5 w-2.5" />
                        Private
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">@{profile.username}</p>
                  {(profile.country || profile.location) && (
                    <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                      <MapPin className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      {profile.country || profile.location}
                    </p>
                  )}
                </div>

                {profile.bio && (
                  <p className="mt-4 max-w-2xl whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text-primary)]">
                    {profile.bio}
                  </p>
                )}

                {/* Public Hobbies & Music Taste (NEVER displays DOB, Height, or Lifestyle Preferences) */}
                {((profile.hobbies && profile.hobbies.length > 0) ||
                  (profile.musicTaste && profile.musicTaste.length > 0)) && (
                  <div className="mt-4 space-y-2.5">
                    {profile.hobbies && profile.hobbies.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                          <Sparkles className="h-3 w-3" />
                          Hobbies
                        </span>
                        {profile.hobbies.map((hobby) => (
                          <span
                            key={hobby}
                            className="rounded-full border border-[var(--divider)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]"
                          >
                            {hobby}
                          </span>
                        ))}
                      </div>
                    )}
                    {profile.musicTaste && profile.musicTaste.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                          <Music2 className="h-3 w-3" />
                          Music
                        </span>
                        {profile.musicTaste.map((genre) => (
                          <span
                            key={genre}
                            className="rounded-full border border-[var(--divider)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]"
                          >
                            {genre}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {profile.interests && profile.interests.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[var(--accent)]">
                    {profile.interests.map((interest, idx) => (
                      <span key={interest} className="inline-flex items-center gap-2">
                        <span>{interest}</span>
                        {idx < profile.interests.length - 1 && (
                          <span aria-hidden="true" className="text-[var(--text-muted)]">
                            ·
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-5 border-t border-[var(--divider)] pt-4 text-sm tabular-nums">
                  <div>
                    <span className="font-semibold text-[var(--text-primary)]">{profile.postsCount}</span>{' '}
                    <span className="text-[var(--text-muted)]">posts</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSocialModal('followers')}
                    className="transition-opacity hover:opacity-80"
                  >
                    <span className="font-semibold text-[var(--text-primary)]">{profile.followersCount}</span>{' '}
                    <span className="text-[var(--text-muted)]">followers</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openSocialModal('following')}
                    className="transition-opacity hover:opacity-80"
                  >
                    <span className="font-semibold text-[var(--text-primary)]">{profile.followingCount}</span>{' '}
                    <span className="text-[var(--text-muted)]">following</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Profile Completion Card — strictly visible only to the profile owner */}
            {isSelf && (
              <ProfileCompletionCard
                completion={completion}
                onCompleteField={(field) => openEditModal(field)}
              />
            )}

            {hidePrivateContent ? (
              <div className="liquid-surface rounded-3xl p-10 text-center">
                <Lock className="mx-auto h-7 w-7 text-[var(--accent)]" />
                <h2 className="mt-3 font-display text-base font-semibold text-[var(--text-primary)]">
                  {isBlockedByMe
                    ? `You blocked @${profile.username}`
                    : hasBlockedMe
                      ? 'This profile is unavailable'
                      : 'This account is private'}
                </h2>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  {isBlockedByMe
                    ? 'Unblock this user to view their profile and posts.'
                    : hasBlockedMe
                      ? 'You cannot view posts from this account.'
                      : 'Follow this account to see their posts once your request is accepted.'}
                </p>
              </div>
            ) : (
              <>
                <div className="liquid-segmented flex w-fit items-center gap-1 rounded-full p-1">
                  <button
                    type="button"
                    onClick={() => setTab('posts')}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                      tab === 'posts'
                        ? 'liquid-segmented-active'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Posts
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('reposts')}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                      tab === 'reposts'
                        ? 'liquid-segmented-active'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Reposts
                  </button>
                </div>

                {loadingPosts ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                  </div>
                ) : posts.length === 0 ? (
                  <div className="liquid-surface rounded-3xl p-10 text-center text-sm text-[var(--text-secondary)]">
                    {tab === 'posts' ? 'No posts yet.' : 'No reposts yet.'}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {posts.map((post) => (
                      <PostCard
                        key={`${tab}-${post.id}`}
                        post={post}
                        onPostUpdated={(u) => setPosts((prev) => prev.map((p) => (p.id === u.id ? u : p)))}
                        onPostDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* Social Graph Modal */}
      {socialModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={socialModal}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSocialModal(null);
          }}
        >
          <div className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[75dvh] w-full max-w-md flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px]">
            <div className="flex items-center justify-between border-b border-[var(--divider)] pb-3">
              <h2 className="font-display text-base font-semibold capitalize text-[var(--text-primary)]">
                {socialModal === 'requests' ? 'Follow requests' : socialModal}
              </h2>
              <button
                type="button"
                onClick={() => setSocialModal(null)}
                aria-label="Close"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 flex-1 space-y-2.5 overflow-y-auto">
              {loadingSocial ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                </div>
              ) : socialModal === 'requests' ? (
                requestsList.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--text-muted)]">No pending follow requests.</p>
                ) : (
                  requestsList.map((req) => (
                    <div key={req.id} className="flex items-center justify-between gap-3 py-1.5">
                      <Link
                        to={`/profile/${req.fromUsername}`}
                        onClick={() => setSocialModal(null)}
                        className="flex min-w-0 items-center gap-2.5"
                      >
                        <Avatar src={req.fromAvatarUrl} name={req.fromDisplayName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {req.fromDisplayName}
                          </p>
                          <p className="truncate text-[11px] text-[var(--text-muted)]">@{req.fromUsername}</p>
                        </div>
                      </Link>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRespondRequest(req, 'accept')}
                          className="liquid-btn-contrast inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-semibold"
                        >
                          <Check className="h-3 w-3" />
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRespondRequest(req, 'reject')}
                          aria-label="Decline request"
                          className="liquid-btn-secondary flex h-8 w-8 items-center justify-center rounded-full"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : socialList.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--text-muted)]">No {socialModal} yet.</p>
              ) : (
                socialList.map((person) => (
                  <div key={person.id} className="flex items-center justify-between gap-3 py-1.5">
                    <Link
                      to={`/profile/${person.username}`}
                      onClick={() => setSocialModal(null)}
                      className="flex min-w-0 items-center gap-2.5"
                    >
                      <Avatar src={person.avatarUrl} name={person.displayName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {person.displayName}
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">@{person.username}</p>
                      </div>
                    </Link>
                    {isSelf && socialModal === 'followers' && (
                      <button
                        type="button"
                        onClick={() => handleRemoveFollower(person.id)}
                        className="liquid-btn-secondary inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] hover:text-[var(--danger)]"
                      >
                        <UserMinus className="h-3 w-3" />
                        Remove
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Profile Modal (includes Profile Picture, Display Name, Username, Bio, and all 5 profile completion fields) */}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit profile"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingProfile) setEditOpen(false);
          }}
        >
          <form
            onSubmit={handleSaveProfile}
            className="liquid-modal animate-sheet-up sm:animate-glass-in flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-[28px] sm:rounded-[28px]"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--divider)] px-5 py-4 sm:px-6">
              <div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  Edit profile
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  Your age ({profile?.age ?? '—'}) is calculated automatically from your date of birth and cannot be changed manually.
                </p>
              </div>
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => setEditOpen(false)}
                aria-label="Close"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6">
              {/* Profile Picture */}
              <div className="flex items-center gap-4">
                <Avatar
                  src={profile?.avatarUrl}
                  name={editDisplayName || profile?.displayName || 'User'}
                  size="lg"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">Profile picture</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">JPG, PNG, WebP, or GIF</p>
                </div>
                <button
                  type="button"
                  disabled={uploadingAvatar || savingProfile}
                  onClick={() => avatarInputRef.current?.click()}
                  className="liquid-btn-secondary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold disabled:opacity-50"
                >
                  {uploadingAvatar ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                  {uploadingAvatar ? 'Uploading...' : 'Change photo'}
                </button>
              </div>

              <div>
                <label htmlFor="edit-display-name" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Display name
                </label>
                <input
                  id="edit-display-name"
                  type="text"
                  required
                  maxLength={48}
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                />
              </div>

              {/* Username (editable directly inside Edit Profile) */}
              <div>
                <label htmlFor="edit-username-input" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Username
                </label>
                <div className="liquid-input flex h-11 items-center gap-1 rounded-2xl px-3.5">
                  <span className="text-sm font-medium text-[var(--text-muted)]">@</span>
                  <input
                    id="edit-username-input"
                    type="text"
                    required
                    value={editUsername}
                    onChange={(e) => setEditUsername(e.target.value.toLowerCase())}
                    maxLength={24}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="your_username"
                    className="w-full min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                  {usernameAvailability === 'checking' && (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--text-muted)]" />
                  )}
                  {usernameAvailability === 'available' && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
                  )}
                  {(usernameAvailability === 'taken' ||
                    usernameAvailability === 'invalid' ||
                    usernameAvailability === 'error') && (
                    <AlertCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                  )}
                </div>
                {usernameAvailMsg && (
                  <p
                    className={`mt-1.5 text-xs ${
                      usernameAvailability === 'available'
                        ? 'text-[var(--success)]'
                        : usernameAvailability === 'taken' ||
                            usernameAvailability === 'invalid' ||
                            usernameAvailability === 'error'
                          ? 'text-[var(--danger)]'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {usernameAvailMsg}
                  </p>
                )}
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  3–24 characters using lowercase letters, numbers, or underscores. Profile link:{' '}
                  <span className="font-medium text-[var(--text-secondary)]">
                    /profile/{normalizedEditUsername || profile?.username}
                  </span>
                </p>

                {isUsernameChanged && (
                  <div className="liquid-inset mt-3 space-y-2.5 rounded-2xl p-3.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
                      Verify your identity to change username
                    </div>
                    {usesPasswordAuth ? (
                      <div>
                        <label
                          htmlFor="edit-profile-reauth-pw"
                          className="mb-1.5 block text-[11px] text-[var(--text-secondary)]"
                        >
                          Enter your current password to confirm this username change.
                        </label>
                        <input
                          id="edit-profile-reauth-pw"
                          type="password"
                          value={editReauthPassword}
                          onChange={(e) => setEditReauthPassword(e.target.value)}
                          autoComplete="current-password"
                          placeholder="Current password"
                          className="liquid-input h-10 w-full rounded-xl px-3.5 text-sm"
                        />
                      </div>
                    ) : (
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        You will be asked to quickly confirm your Google account when clicking Save Changes.
                      </p>
                    )}
                    <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                      Your Clikzy account ID stays unchanged. Authored posts, recent comments, reposts, stories, pending
                      follow requests, and notifications update automatically.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="edit-bio" className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Bio
                </label>
                <textarea
                  id="edit-bio"
                  rows={3}
                  maxLength={220}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="liquid-input w-full resize-none rounded-2xl p-3.5 text-sm"
                />
              </div>

              <div className="border-t border-[var(--divider)] pt-4">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Profile Completion Fields (20% each)
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  All 5 fields are optional. Complete all 5 to reach 100% and unlock Clikzy Filters.
                </p>
              </div>

              {/* 1. Country (Public) */}
              <div
                ref={(el) => {
                  fieldRefs.current.country = el;
                }}
                className={`space-y-1.5 rounded-2xl transition-all ${
                  focusedField === 'country' ? 'p-3 ring-1 ring-[var(--accent)] bg-[var(--surface-subtle)]' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Country / Location</label>
                  <span className="text-[11px] text-[var(--text-muted)]">Public · 20%</span>
                </div>
                <CountrySelector
                  label="Select your country"
                  value={editCountry}
                  onChange={setEditCountry}
                  placeholder="Search countries..."
                />
              </div>

              {/* 2. Hobbies (Public) */}
              <div
                ref={(el) => {
                  fieldRefs.current.hobbies = el;
                }}
                className={`space-y-2 rounded-2xl transition-all ${
                  focusedField === 'hobbies' ? 'p-3 ring-1 ring-[var(--accent)] bg-[var(--surface-subtle)]' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Hobbies</label>
                  <span className="text-[11px] text-[var(--text-muted)]">Public · 20%</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HOBBY_OPTIONS.map((hobby) => {
                    const selected = editHobbies.includes(hobby);
                    return (
                      <button
                        key={hobby}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setEditHobbies((prev) => toggleSelection(prev, hobby))}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {hobby}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Music Taste (Public) */}
              <div
                ref={(el) => {
                  fieldRefs.current.musicTaste = el;
                }}
                className={`space-y-2 rounded-2xl transition-all ${
                  focusedField === 'musicTaste' ? 'p-3 ring-1 ring-[var(--accent)] bg-[var(--surface-subtle)]' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">Music Taste</label>
                  <span className="text-[11px] text-[var(--text-muted)]">Public · 20%</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {MUSIC_GENRE_OPTIONS.map((genre) => {
                    const selected = editMusicTaste.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setEditMusicTaste((prev) => toggleSelection(prev, genre))}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Height (Strictly Private) */}
              <div
                ref={(el) => {
                  fieldRefs.current.height = el;
                }}
                className={`space-y-2 rounded-2xl transition-all ${
                  focusedField === 'height' ? 'p-3 ring-1 ring-[var(--accent)] bg-[var(--surface-subtle)]' : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Lock className="h-3 w-3 text-[var(--text-muted)]" />
                    Height
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">Private · 20%</span>
                    <div className="liquid-segmented flex items-center rounded-full p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => handleHeightUnitSwitch('cm')}
                        className={`rounded-full px-2.5 py-0.5 font-semibold transition-colors ${
                          editHeightUnit === 'cm'
                            ? 'liquid-segmented-active'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        cm
                      </button>
                      <button
                        type="button"
                        onClick={() => handleHeightUnitSwitch('ft_in')}
                        className={`rounded-full px-2.5 py-0.5 font-semibold transition-colors ${
                          editHeightUnit === 'ft_in'
                            ? 'liquid-segmented-active'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        ft / in
                      </button>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Never shown publicly. Stored privately only for profile completion.
                </p>
                {editHeightUnit === 'cm' ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={HEIGHT_MIN_CM}
                      max={HEIGHT_MAX_CM}
                      value={editHeightCm}
                      onChange={(e) => setEditHeightCm(e.target.value)}
                      placeholder="e.g. 175"
                      aria-label="Height in centimeters"
                      className="liquid-input h-11 flex-1 rounded-2xl px-4 text-sm tabular-nums"
                    />
                    <span className="text-xs font-medium text-[var(--text-secondary)]">cm</span>
                    {editHeightCm && (
                      <button
                        type="button"
                        onClick={() => setEditHeightCm('')}
                        className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={3}
                      max={8}
                      value={editHeightFeet}
                      onChange={(e) => setEditHeightFeet(e.target.value)}
                      placeholder="5"
                      aria-label="Height feet"
                      className="liquid-input h-11 w-24 rounded-2xl px-4 text-sm tabular-nums"
                    />
                    <span className="text-xs text-[var(--text-secondary)]">ft</span>
                    <input
                      type="number"
                      min={0}
                      max={11}
                      value={editHeightInches}
                      onChange={(e) => setEditHeightInches(e.target.value)}
                      placeholder="9"
                      aria-label="Height inches"
                      className="liquid-input h-11 w-24 rounded-2xl px-4 text-sm tabular-nums"
                    />
                    <span className="text-xs text-[var(--text-secondary)]">in</span>
                    {(editHeightFeet || editHeightInches) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditHeightFeet('');
                          setEditHeightInches('');
                        }}
                        className="ml-auto text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 5. Lifestyle Preferences (Strictly Private) */}
              <div
                ref={(el) => {
                  fieldRefs.current.lifestyle = el;
                }}
                className={`space-y-2 rounded-2xl transition-all ${
                  focusedField === 'lifestyle' ? 'p-3 ring-1 ring-[var(--accent)] bg-[var(--surface-subtle)]' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Lock className="h-3 w-3 text-[var(--text-muted)]" />
                    Lifestyle Preferences
                  </label>
                  <span className="text-[11px] text-[var(--text-muted)]">Private · 20%</span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Never shown publicly. Stored privately and used only for discovery matching.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {LIFESTYLE_OPTIONS.map((item) => {
                    const selected = editLifestyle.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setEditLifestyle((prev) => toggleSelection(prev, item))}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Additional interests (optional, comma separated)
                </label>
                <input
                  type="text"
                  value={editInterests}
                  onChange={(e) => setEditInterests(e.target.value)}
                  placeholder="Film photography, hiking, indie music"
                  className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                />
              </div>
              {editError && (
                <div className="flex items-start gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--divider)] px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:px-6">
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => setEditOpen(false)}
                className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  savingProfile ||
                  !normalizedEditUsername ||
                  (isUsernameChanged &&
                    (usernameAvailability !== 'available' ||
                      (usesPasswordAuth && !editReauthPassword.trim())))
                }
                className="liquid-btn-primary inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
              >
                {savingProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {savingProfile ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {reportOpen && profile && (
        <ReportModal
          targetType="user"
          targetId={profile.id}
          targetLabel={`@${profile.username}`}
          onClose={() => setReportOpen(false)}
        />
      )}
    </AppLayout>
  );
}
