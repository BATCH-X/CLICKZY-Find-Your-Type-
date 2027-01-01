import {
  AlertCircle,
  Ban,
  Bookmark,
  Camera,
  Check,
  CheckCircle2,
  Flag,
  FolderPlus,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Pencil,
  Settings,
  Trash2,
  Upload,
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
import { formatFriendlyError } from '../utils/formatError.ts';
import {
  cmToFeetInches,
  COMPLETION_FIELD_WEIGHT_LABEL,
  feetInchesToCm,
  GENDER_OPTIONS,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  HOBBY_OPTIONS,
  LIFESTYLE_OPTIONS,
  MUSIC_GENRE_OPTIONS,
  normalizeGender,
  type GenderValue,
  type HeightUnit,
  type ProfileCompletionFieldKey,
} from '../constants/profileOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import { validateMediaFile } from '../services/media/mediaService.ts';
import type { FollowRequestItem, PostItem, SavedCollectionItem, UserProfile } from '../types/index.ts';
import { formatLastActive } from '../utils/presenceFormat.ts';
import { computeProfileCompletion } from '../utils/profileCompletion.ts';
import { emitRecommendationsChanged } from '../utils/recommendationEvents.ts';

const USERNAME_FORMAT_RE = /^[a-z0-9_]{3,24}$/;
type UsernameAvailabilityState = 'idle' | 'same' | 'invalid' | 'checking' | 'available' | 'taken' | 'error';

function toggleSelection(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((v) => v !== item) : [...list, item];
}

export function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { user: currentUser, health, updateLocalUser } = useAuth();
  const { getUserPresence, watchPresence, ownPresenceConnected, isRtdbConfigured } = useSocket();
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

  const initialTab = searchParams.get('tab') === 'saved' ? 'saved' : 'posts';
  const [tab, setTab] = useState<'posts' | 'reposts' | 'saved'>(initialTab);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [collections, setCollections] = useState<SavedCollectionItem[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string>('');
  const [newCollectionName, setNewCollectionName] = useState('');
  const [creatingCollection, setCreatingCollection] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [usernameAvailability, setUsernameAvailability] = useState<UsernameAvailabilityState>('idle');
  const [usernameAvailMsg, setUsernameAvailMsg] = useState('');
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
  const [editGender, setEditGender] = useState<GenderValue>('');
  const [focusedField, setFocusedField] = useState<ProfileCompletionFieldKey | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarProgress, setAvatarProgress] = useState(0);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<{
    kind: 'avatar';
    file: File;
    previewUrl: string;
  } | null>(null);
  const [mediaModalError, setMediaModalError] = useState('');
  const mediaAbortRef = useRef<AbortController | null>(null);

  const [socialModal, setSocialModal] = useState<'followers' | 'following' | 'requests' | null>(null);
  const [socialList, setSocialList] = useState<UserProfile[]>([]);
  const [requestsList, setRequestsList] = useState<FollowRequestItem[]>([]);
  const [loadingSocial, setLoadingSocial] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [followAnimKey, setFollowAnimKey] = useState(0);
  const [blockBusy, setBlockBusy] = useState(false);
  const [reqBusy, setReqBusy] = useState<Record<string, 'accept' | 'reject' | undefined>>({});

  const [reportOpen, setReportOpen] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const fieldRefs = useRef<Record<ProfileCompletionFieldKey, HTMLDivElement | null>>({
    country: null,
    hobbies: null,
    musicTaste: null,
    height: null,
    lifestyle: null,
    gender: null,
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
    if (tab === 'saved') {
      if (!isSelf || !currentUser?.id || !dataService.getSavedPosts) {
        setPosts([]);
        return;
      }
      setLoadingPosts(true);
      try {
        const [savedList, colList] = await Promise.all([
          dataService.getSavedPosts(currentUser.id, activeCollectionId || undefined),
          dataService.getSavedCollections ? dataService.getSavedCollections(currentUser.id) : Promise.resolve([]),
        ]);
        setPosts(savedList);
        setCollections(colList);
      } catch {
        setPosts([]);
      } finally {
        setLoadingPosts(false);
      }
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
  }, [username, tab, currentUser?.id, isSelf, activeCollectionId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  // If viewer switches to someone else's profile, never leave Saved tab active
  useEffect(() => {
    if (!loading && !isSelf && tab === 'saved') {
      setTab('posts');
    }
  }, [loading, isSelf, tab]);

  const handleCreateCollection = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentUser?.id || !dataService.createSavedCollection || !newCollectionName.trim() || creatingCollection) return;
    setCreatingCollection(true);
    try {
      const created = await dataService.createSavedCollection(currentUser.id, newCollectionName.trim());
      setCollections((prev) => [...prev, created]);
      setNewCollectionName('');
      showToast(`Collection "${created.name}" created`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create collection.', 'error');
    } finally {
      setCreatingCollection(false);
    }
  };

  const handleDeleteCollection = async (col: SavedCollectionItem) => {
    if (!currentUser?.id || !dataService.deleteSavedCollection) return;
    try {
      await dataService.deleteSavedCollection(currentUser.id, col.id);
      setCollections((prev) => prev.filter((c) => c.id !== col.id));
      if (activeCollectionId === col.id) setActiveCollectionId('');
      showToast(`Deleted collection "${col.name}"`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete collection.', 'error');
    }
  };

  // Real-time relationship listener so Follow / Requested / Following stays exact
  useEffect(() => {
    if (!currentUser?.id || !profile?.id || isSelf || !dataService.subscribeToFollowRelationship) {
      return;
    }
    return dataService.subscribeToFollowRelationship(currentUser.id, profile.id, (rel) => {
      setIsFollowing(rel.isFollowing);
      setFollowReqStatus(rel.followRequestStatus);
    });
  }, [currentUser?.id, profile?.id, isSelf]);

  // Real-time profile counts listener so followers/following stay exact after accept/reject/unfollow
  useEffect(() => {
    if (!profile?.id || !dataService.subscribeToUserProfileCounts) return;
    return dataService.subscribeToUserProfileCounts(profile.id, (counts) => {
      setProfile((prev) =>
        prev && prev.id === profile.id
          ? {
              ...prev,
              followersCount: counts.followersCount,
              followingCount: counts.followingCount,
              postsCount: counts.postsCount,
            }
          : prev
      );
    });
  }, [profile?.id]);

  // Live incoming follow requests subscription while the requests modal is open
  useEffect(() => {
    if (socialModal !== 'requests' || !isSelf || !profile?.id || !dataService.subscribeToFollowRequests) {
      return;
    }
    return dataService.subscribeToFollowRequests(profile.id, (list) => {
      setRequestsList(list);
      setLoadingSocial(false);
    });
  }, [socialModal, isSelf, profile?.id]);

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
    if (!currentUser || !dataService.respondToFollowRequest || reqBusy[req.id]) return;
    setReqBusy((prev) => ({ ...prev, [req.id]: action }));
    try {
      await dataService.respondToFollowRequest(currentUser, req.fromId, action);
      setRequestsList((prev) => prev.filter((r) => r.id !== req.id));
      showToast(action === 'accept' ? `Accepted @${req.fromUsername}` : `Rejected @${req.fromUsername}`, 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update request.'), 'error');
    } finally {
      setReqBusy((prev) => ({ ...prev, [req.id]: undefined }));
    }
  };

  const completion = useMemo(() => computeProfileCompletion(profile), [profile]);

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
      setEditGender(normalizeGender(profile.gender));
      setFocusedField(focus || null);
      setEditOpen(true);

      // Re-fetch owner-only profile if gender wasn't hydrated yet so saved selection always appears
      if (isSelf && currentUser?.id && profile.gender === undefined && dataService.getCurrentUserProfile) {
        dataService
          .getCurrentUserProfile(currentUser.id)
          .then((fresh) => {
            if (!fresh) return;
            setProfile((prev) => (prev && prev.id === fresh.id ? { ...prev, ...fresh } : prev));
            setEditGender(normalizeGender(fresh.gender));
          })
          .catch(() => {});
      }

      if (focus) {
        window.setTimeout(() => {
          fieldRefs.current[focus]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 120);
      }
    },
    [profile, isSelf, currentUser?.id]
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
        rawFocus && ['country', 'hobbies', 'musicTaste', 'height', 'lifestyle', 'gender'].includes(rawFocus)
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
    if (isUsernameChanged && usernameAvailability !== 'available') {
      setEditError('Please choose an available username before saving.');
      return;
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
        gender: editGender,
      });
      const finalUser: UserProfile = { ...updated, username: latestUsername };
      setProfile(finalUser);
      updateLocalUser(finalUser);
      setEditError('');
      setEditOpen(false);
      setFocusedField(null);
      emitRecommendationsChanged('profile_updated');

      const nextCompletion = computeProfileCompletion(finalUser);
      if (isUsernameChanged) {
        showToast(`Profile saved — username updated to @${finalUser.username}`, 'success');
        navigate(`/profile/${finalUser.username}`, { replace: true });
      } else {
        showToast(
          nextCompletion.isComplete
            ? 'Profile 100% complete — Filters unlocked!'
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

  useEffect(() => {
    return () => {
      mediaAbortRef.current?.abort();
      if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
    };
  }, [pendingMedia?.previewUrl]);

  const closeMediaPreview = () => {
    if (uploadingAvatar) {
      mediaAbortRef.current?.abort();
      return;
    }
    if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
    setPendingMedia(null);
    setMediaModalError('');
  };

  const handleAvatarSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentUser) return;
    try {
      validateMediaFile(file, 'profile', 'image');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Please select a valid image (max 8 MB).'), 'error');
      return;
    }
    if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
    setMediaModalError('');
    setPendingMedia({ kind: 'avatar', file, previewUrl: URL.createObjectURL(file) });
  };

  const handleConfirmPendingMedia = async () => {
    if (!pendingMedia || !currentUser) return;
    setMediaModalError('');
    const controller = new AbortController();
    mediaAbortRef.current = controller;

    setUploadingAvatar(true);
    setAvatarProgress(4);

    try {
      const updated = await dataService.uploadAvatar(
        currentUser.id,
        pendingMedia.file,
        (pct) => setAvatarProgress(Math.max(4, Math.min(100, Math.round(pct)))),
        { signal: controller.signal }
      );
      setProfile(updated);
      updateLocalUser(updated);
      URL.revokeObjectURL(pendingMedia.previewUrl);
      setPendingMedia(null);
      showToast('Profile picture updated', 'success');
    } catch (err) {
      if (controller.signal.aborted) {
        setMediaModalError('Upload canceled.');
        showToast('Upload canceled', 'info');
      } else {
        const msg = formatFriendlyError(err, 'Unable to upload avatar.');
        setMediaModalError(msg);
      }
    } finally {
      mediaAbortRef.current = null;
      setUploadingAvatar(false);
      setAvatarProgress(0);
    }
  };

  const handleAvatarRemove = async () => {
    if (!currentUser || !profile?.avatarUrl || removingAvatar || !dataService.removeAvatar) return;
    setRemovingAvatar(true);
    try {
      const updated = await dataService.removeAvatar(currentUser.id);
      setProfile(updated);
      updateLocalUser(updated);
      showToast('Profile picture removed', 'success');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to remove profile picture.'), 'error');
    } finally {
      setRemovingAvatar(false);
    }
  };

  const handleToggleFollow = async () => {
    if (!currentUser) {
      navigate('/welcome');
      return;
    }
    if (!profile || followBusy) return;
    setFollowBusy(true);
    try {
      const res = await dataService.toggleFollow(currentUser, profile.id, profile.isPrivate);
      setIsFollowing(res.isFollowing);
      setFollowReqStatus(res.requestStatus || 'none');
      setFollowAnimKey((k) => k + 1);
      setProfile((prev) => (prev ? { ...prev, followersCount: res.followersCount } : prev));
      showToast(
        res.requestStatus === 'pending'
          ? `Follow request sent to @${profile.username}`
          : res.isFollowing
            ? `Following @${profile.username}`
            : `Unfollowed @${profile.username}`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update follow state.', 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!currentUser || !profile || blockBusy) return;
    setBlockBusy(true);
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
    } finally {
      setBlockBusy(false);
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

  const [presenceTick, setPresenceTick] = useState(() => Date.now());
  const viewedProfileId = profile?.id || null;

  useEffect(() => {
    if (!viewedProfileId || isSelf) return;
    return watchPresence(viewedProfileId);
  }, [viewedProfileId, isSelf, watchPresence]);

  useEffect(() => {
    const id = window.setInterval(() => setPresenceTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const viewedPresence = getUserPresence(viewedProfileId);
  const liveOnline = profile
    ? isSelf
      ? isRtdbConfigured && ownPresenceConnected
      : viewedPresence.state === 'online'
    : false;
  const profileLastActive =
    !isSelf && viewedPresence.state === 'offline'
      ? formatLastActive(viewedPresence.lastSeen, presenceTick)
      : null;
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
            <section className="liquid-surface relative overflow-hidden rounded-3xl">
              {isSelf && (
                <Link
                  to="/settings"
                  aria-label="Open Settings"
                  title="Settings"
                  className="liquid-btn-secondary absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-primary)] transition-transform hover:scale-[1.03] active:scale-95 sm:right-5 sm:top-5"
                >
                  <Settings className="h-[18px] w-[18px]" strokeWidth={1.9} />
                </Link>
              )}
              <div className="p-5 sm:p-7">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div className="relative w-fit">
                    <div className="rounded-full border-2 border-[var(--glass-border-strong)] bg-[var(--canvas)]">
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
                          onChange={handleAvatarSelect}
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
                              key={followAnimKey}
                              type="button"
                              disabled={followBusy}
                              onClick={handleToggleFollow}
                              className={`h-9 min-w-[96px] rounded-full px-4 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                                followAnimKey > 0 ? 'animate-follow-pop' : ''
                              } ${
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
                          disabled={blockBusy}
                          onClick={handleToggleBlock}
                          aria-label={isBlockedByMe ? 'Unblock user' : 'Block user'}
                          title={isBlockedByMe ? 'Unblock' : 'Block'}
                          className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium hover:text-[var(--danger)] disabled:opacity-50"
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
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-[var(--text-muted)]">
                    <span>@{profile.username}</span>
                    {!isSelf && liveOnline ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--success)]">
                        <span
                          aria-hidden="true"
                          className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--success)]"
                        />
                        Online
                      </span>
                    ) : !isSelf && profileLastActive ? (
                      <span className="text-xs text-[var(--text-secondary)]">{profileLastActive}</span>
                    ) : null}
                  </div>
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

                {/* Hobbies, music taste, interests, DOB, height, and lifestyle preferences stay hidden from public profiles */}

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
                  {isSelf && dataService.getSavedPosts && (
                    <button
                      type="button"
                      onClick={() => setTab('saved')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                        tab === 'saved'
                          ? 'liquid-segmented-active'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      Saved
                    </button>
                  )}
                </div>

                {isSelf && tab === 'saved' && (
                  <div className="liquid-surface space-y-3 rounded-3xl p-4 sm:p-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveCollectionId('')}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                          activeCollectionId === ''
                            ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'bg-[var(--hover-bg)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        All saved
                      </button>
                      {collections.map((col) => (
                        <div key={col.id} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => setActiveCollectionId(col.id)}
                            className={`rounded-l-full py-1.5 pl-3.5 pr-2 text-xs font-semibold transition-colors ${
                              activeCollectionId === col.id
                                ? 'bg-[var(--accent)] text-[var(--text-on-accent)]'
                                : 'bg-[var(--hover-bg)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {col.name} <span className="opacity-70 tabular-nums">({col.postCount})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCollection(col)}
                            aria-label={`Delete collection ${col.name}`}
                            className={`rounded-r-full py-1.5 pl-1 pr-2.5 text-xs transition-colors ${
                              activeCollectionId === col.id
                                ? 'bg-[var(--accent)] text-[var(--text-on-accent)]/80 hover:text-[var(--text-on-accent)]'
                                : 'bg-[var(--hover-bg)] text-[var(--text-muted)] hover:text-[var(--danger)]'
                            }`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <form onSubmit={handleCreateCollection} className="flex max-w-sm items-center gap-2">
                      <FolderPlus className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      <input
                        type="text"
                        value={newCollectionName}
                        onChange={(e) => setNewCollectionName(e.target.value)}
                        maxLength={40}
                        placeholder="New collection name..."
                        className="liquid-input h-9 min-w-0 flex-1 rounded-full px-3.5 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={creatingCollection || !newCollectionName.trim()}
                        className="liquid-btn-secondary inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-xs font-semibold disabled:opacity-40"
                      >
                        Create
                      </button>
                    </form>
                  </div>
                )}

                {loadingPosts ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                  </div>
                ) : posts.length === 0 ? (
                  <div className="liquid-surface rounded-3xl p-10 text-center text-sm text-[var(--text-secondary)]">
                    {tab === 'posts'
                      ? 'No posts yet.'
                      : tab === 'reposts'
                        ? 'No reposts yet.'
                        : activeCollectionId
                          ? 'No saved posts in this collection yet.'
                          : 'No saved posts yet. Tap the bookmark icon on any post to save it here.'}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {posts.map((post) => (
                      <PostCard
                        key={`${tab}-${post.id}`}
                        post={post}
                        onPostUpdated={(u) => {
                          if (tab === 'saved' && u.isSaved === false) {
                            setPosts((prev) => prev.filter((p) => p.id !== u.id));
                            return;
                          }
                          if (tab === 'saved' && activeCollectionId && !(u.savedCollectionIds || []).includes(activeCollectionId)) {
                            setPosts((prev) => prev.filter((p) => p.id !== u.id));
                            return;
                          }
                          setPosts((prev) => {
                            const updated = prev.map((p) => (p.id === u.id ? u : p));
                            if (tab === 'posts') {
                              return [...updated].sort((a, b) => {
                                if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
                                if (a.isPinned && b.isPinned) {
                                  return Date.parse(b.pinnedAt || b.createdAt) - Date.parse(a.pinnedAt || a.createdAt);
                                }
                                return Date.parse(b.createdAt) - Date.parse(a.createdAt);
                              });
                            }
                            return updated;
                          });
                        }}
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
                  requestsList.map((req) => {
                    const busyAction = reqBusy[req.id];
                    const isBusy = Boolean(busyAction);
                    return (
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
                            disabled={isBusy}
                            onClick={() => handleRespondRequest(req, 'accept')}
                            className="liquid-btn-contrast inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                          >
                            {busyAction === 'accept' ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Check className="h-3 w-3" />
                            )}
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRespondRequest(req, 'reject')}
                            className="liquid-btn-secondary inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-semibold whitespace-nowrap hover:text-[var(--danger)] disabled:opacity-50"
                          >
                            {busyAction === 'reject' ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <X className="h-3 w-3" />
                            )}
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })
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
              <div className="space-y-3 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3.5">
                <div className="flex flex-wrap items-center gap-3.5">
                  <Avatar
                    src={profile?.avatarUrl}
                    name={editDisplayName || profile?.displayName || 'User'}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">Profile picture</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      JPG, PNG, WebP, or GIF · Max 8 MB
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={uploadingAvatar || removingAvatar || savingProfile}
                        onClick={() => avatarInputRef.current?.click()}
                        className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold disabled:opacity-50"
                      >
                        {uploadingAvatar ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : profile?.avatarUrl ? (
                          <Camera className="h-3.5 w-3.5" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" />
                        )}
                        {uploadingAvatar
                          ? `Uploading ${avatarProgress}%`
                          : profile?.avatarUrl
                            ? 'Change photo'
                            : 'Upload photo'}
                      </button>
                      {profile?.avatarUrl && (
                        <button
                          type="button"
                          disabled={uploadingAvatar || removingAvatar || savingProfile}
                          onClick={handleAvatarRemove}
                          className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50"
                        >
                          {removingAvatar ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {uploadingAvatar && avatarProgress > 0 && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]" role="progressbar" aria-valuenow={avatarProgress} aria-valuemin={0} aria-valuemax={100}>
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
                      style={{ width: `${avatarProgress}%` }}
                    />
                  </div>
                )}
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
                  <p className="liquid-inset mt-3 rounded-2xl px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    Your account ID stays unchanged. Authored posts, recent comments, reposts, pending
                    follow requests, and notifications update automatically.
                  </p>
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
                  Profile Completion Fields ({COMPLETION_FIELD_WEIGHT_LABEL} each)
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  All 6 fields are optional and equally weighted. Complete all 6 to reach 100% and unlock Filters.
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
                  <span className="text-[11px] text-[var(--text-muted)]">Public · {COMPLETION_FIELD_WEIGHT_LABEL}</span>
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
                  <span className="text-[11px] text-[var(--text-muted)]">Private · {COMPLETION_FIELD_WEIGHT_LABEL}</span>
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
                  <span className="text-[11px] text-[var(--text-muted)]">Private · {COMPLETION_FIELD_WEIGHT_LABEL}</span>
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
                    <span className="text-[11px] text-[var(--text-muted)]">Private · {COMPLETION_FIELD_WEIGHT_LABEL}</span>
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
                  <span className="text-[11px] text-[var(--text-muted)]">Private · {COMPLETION_FIELD_WEIGHT_LABEL}</span>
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

              {/* 6. Gender (Strictly Private) */}
              <div
                ref={(el) => {
                  fieldRefs.current.gender = el;
                }}
                className={`space-y-2 rounded-2xl transition-all ${
                  focusedField === 'gender' ? 'p-3 ring-1 ring-[var(--accent)] bg-[var(--surface-subtle)]' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Lock className="h-3 w-3 text-[var(--text-muted)]" />
                    Gender
                  </label>
                  <div className="flex items-center gap-2.5">
                    {editGender && (
                      <button
                        type="button"
                        onClick={() => setEditGender('')}
                        className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Clear
                      </button>
                    )}
                    <span className="text-[11px] text-[var(--text-muted)]">Private · {COMPLETION_FIELD_WEIGHT_LABEL}</span>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Never shown publicly. Selecting “Prefer not to say” counts toward profile completion.
                </p>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Gender">
                  {GENDER_OPTIONS.map((opt) => {
                    const selected = editGender === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setEditGender(opt.value)}
                        className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-transparent bg-[var(--accent)] text-[var(--text-on-accent)]'
                            : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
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
                  (isUsernameChanged && usernameAvailability !== 'available')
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

      {/* Avatar Preview & Confirm Modal */}
      {pendingMedia && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-[var(--scrim)] p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Preview profile picture"
          onClick={(e) => {
            if (e.target === e.currentTarget && !uploadingAvatar) {
              closeMediaPreview();
            }
          }}
        >
          <div className="liquid-modal animate-sheet-up sm:animate-glass-in w-full max-w-md space-y-4 rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:rounded-[28px] sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Preview profile picture
              </h2>
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={closeMediaPreview}
                aria-label="Close"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-3 py-4">
              <div className="h-36 w-36 overflow-hidden rounded-full border-4 border-[var(--glass-border-strong)] bg-[var(--surface-subtle)] shadow-lg">
                <img
                  src={pendingMedia.previewUrl}
                  alt="Profile picture preview"
                  className="h-full w-full object-cover"
                />
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                JPG, PNG, WebP, or GIF · Max 8 MB
              </p>
            </div>

            {uploadingAvatar && (
              <div className="space-y-1.5 rounded-2xl border border-[var(--divider)] bg-[var(--surface-subtle)] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">
                    Uploading... {avatarProgress}%
                  </span>
                  <button
                    type="button"
                    onClick={() => mediaAbortRef.current?.abort()}
                    className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                  >
                    Cancel upload
                  </button>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--hover-bg)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
                    style={{ width: `${avatarProgress}%` }}
                  />
                </div>
              </div>
            )}

            {mediaModalError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{mediaModalError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeMediaPreview}
                className="liquid-btn-secondary inline-flex h-10 items-center rounded-full px-4 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => void handleConfirmPendingMedia()}
                className="liquid-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
              >
                {uploadingAvatar && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {uploadingAvatar ? 'Saving...' : 'Save photo'}
              </button>
            </div>
          </div>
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
