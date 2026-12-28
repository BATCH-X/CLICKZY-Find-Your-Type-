import type { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { deleteFromCloudinary, uploadBufferToCloudinary } from '../config/cloudinary.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { Follow, Notification, User } from '../models/index.ts';
import { emitNotificationToUser, isUserOnline } from '../sockets/index.ts';
import { calculateAge, computeServerCompletion, escapeRegex, serializeUser } from '../utils/serialize.ts';

const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required.').max(48),
  bio: z.string().trim().max(220).optional().default(''),
  location: z.string().trim().max(60).optional().default(''),
  country: z.string().trim().max(64).optional(),
  interests: z.array(z.string().trim().max(28)).max(8).optional(),
  hobbies: z.array(z.string().trim().max(32)).max(20).optional(),
  musicTaste: z.array(z.string().trim().max(32)).max(16).optional(),
  heightCm: z.number().int().min(90).max(250).nullable().optional(),
  heightUnit: z.enum(['cm', 'ft_in']).optional(),
  lifestylePreferences: z.array(z.string().trim().max(36)).max(16).optional(),
});

const changeUsernameSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,24}$/, 'Username must be 3–24 characters using lowercase letters, numbers, or underscores.'),
});

const discoverSchema = z.object({
  countries: z.array(z.string().trim().max(64)).max(50).optional().default([]),
  ageMin: z.number().int().min(13).max(120).nullable().optional().default(null),
  ageMax: z.number().int().min(13).max(120).nullable().optional().default(null),
  heightMinCm: z.number().int().min(90).max(250).nullable().optional().default(null),
  heightMaxCm: z.number().int().min(90).max(250).nullable().optional().default(null),
  hobbies: z.array(z.string().trim().max(32)).max(20).optional().default([]),
  musicTaste: z.array(z.string().trim().max(32)).max(16).optional().default([]),
  lifestylePreferences: z.array(z.string().trim().max(36)).max(16).optional().default([]),
  searchQuery: z.string().trim().max(60).optional().default(''),
});

export async function getProfileByUsername(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    if (!username) {
      res.status(400).json({ error: 'Username is required.' });
      return;
    }

    const basic = await User.findOne({ username }).select('+heightCm +heightUnit +lifestylePreferences').lean();
    if (!basic) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const isSelf = Boolean(req.userId && String(basic._id) === req.userId);
    let isFollowing = false;

    if (req.userId && !isSelf) {
      const follow = await Follow.findOne({ follower: req.userId, following: basic._id }).select('_id').lean();
      isFollowing = Boolean(follow);
    }

    res.json({
      user: {
        ...serializeUser(basic, isSelf),
        isOnline: isUserOnline(String(basic._id)) || Boolean(basic.isOnline),
      },
      isSelf,
      isFollowing,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateProfile(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data.' });
      return;
    }

    const updates: Record<string, unknown> = {
      displayName: parsed.data.displayName,
      bio: parsed.data.bio,
      location: parsed.data.location || parsed.data.country || '',
    };

    if (parsed.data.country !== undefined) updates.country = parsed.data.country;
    if (parsed.data.interests) updates.interests = Array.from(new Set(parsed.data.interests.filter(Boolean)));
    if (parsed.data.hobbies !== undefined) updates.hobbies = Array.from(new Set(parsed.data.hobbies.filter(Boolean)));
    if (parsed.data.musicTaste !== undefined) updates.musicTaste = Array.from(new Set(parsed.data.musicTaste.filter(Boolean)));
    if (parsed.data.heightCm !== undefined) updates.heightCm = parsed.data.heightCm;
    if (parsed.data.heightUnit !== undefined) updates.heightUnit = parsed.data.heightUnit;
    if (parsed.data.lifestylePreferences !== undefined) {
      updates.lifestylePreferences = Array.from(new Set(parsed.data.lifestylePreferences.filter(Boolean)));
    }

    const updated = await User.findByIdAndUpdate(req.userId, { $set: updates }, { new: true }).select(
      '+heightCm +heightUnit +lifestylePreferences'
    );
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    res.json({ user: serializeUser(updated, true) });
  } catch (err) {
    next(err);
  }
}

export async function changeUsername(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const parsed = changeUsernameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid username.' });
      return;
    }

    const newUsername = parsed.data.username;
    const current = await User.findById(req.userId).select('+heightCm +heightUnit +lifestylePreferences');
    if (!current) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (current.username === newUsername) {
      res.status(400).json({ error: 'Please choose a different username from your current one.' });
      return;
    }

    const taken = await User.findOne({ username: newUsername }).select('_id').lean();
    if (taken && String(taken._id) !== req.userId) {
      res.status(409).json({ error: 'That username is already taken. Please choose another.' });
      return;
    }

    current.username = newUsername;
    await current.save();

    res.json({
      user: serializeUser(current, true),
      updatedReferences: { normalizedByUserId: 1 },
    });
  } catch (err) {
    next(err);
  }
}

export async function uploadProfileAvatar(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Please choose an image file.' });
      return;
    }

    const user = await User.findById(req.userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const uploaded = await uploadBufferToCloudinary(req.file.buffer, 'avatars', 'image');
    const previousPublicId = user.avatarPublicId;

    user.avatarUrl = uploaded.url;
    user.avatarPublicId = uploaded.publicId;
    await user.save();

    if (previousPublicId) {
      await deleteFromCloudinary(previousPublicId, 'image');
    }

    res.json({ user: serializeUser(user, true) });
  } catch (err) {
    next(err);
  }
}

export async function toggleFollow(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId || !req.user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const targetId = String(req.params.userId || '');
    if (!mongoose.isValidObjectId(targetId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (targetId === req.userId) {
      res.status(400).json({ error: 'You cannot follow yourself.' });
      return;
    }

    const target = await User.findById(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const existing = await Follow.findOne({ follower: req.userId, following: targetId });
    if (existing) {
      await existing.deleteOne();
      await User.findByIdAndUpdate(targetId, { $inc: { followersCount: -1 } });
      await User.findByIdAndUpdate(req.userId, { $inc: { followingCount: -1 } });
      const refreshed = await User.findById(targetId).select('followersCount').lean();
      res.json({ isFollowing: false, followersCount: Math.max(0, refreshed?.followersCount || 0) });
      return;
    }

    await Follow.create({ follower: req.userId, following: targetId });
    await User.findByIdAndUpdate(targetId, { $inc: { followersCount: 1 } });
    await User.findByIdAndUpdate(req.userId, { $inc: { followingCount: 1 } });

    const notif = await Notification.create({
      recipient: targetId,
      actor: req.userId,
      type: 'follow',
      messagePreview: 'started following you',
    });

    emitNotificationToUser(targetId, {
      id: String(notif._id),
      type: notif.type,
      actor: serializeUser(req.user),
      messagePreview: notif.messagePreview,
      isRead: false,
      createdAt: notif.createdAt.toISOString(),
    });

    const refreshed = await User.findById(targetId).select('followersCount').lean();
    res.json({ isFollowing: true, followersCount: Math.max(0, refreshed?.followersCount || 0) });
  } catch (err) {
    next(err);
  }
}

export async function getSuggestions(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const excludeIds: string[] = [];
    if (req.userId) {
      excludeIds.push(req.userId);
      const following = await Follow.find({ follower: req.userId }).select('following').lean();
      for (const f of following) {
        excludeIds.push(String(f.following));
      }
    }

    const users = await User.find({ _id: { $nin: excludeIds } })
      .sort({ followersCount: -1, createdAt: -1 })
      .limit(6)
      .lean();

    res.json({
      users: users.map((u) => ({
        ...serializeUser(u),
        isOnline: isUserOnline(String(u._id)) || Boolean(u.isOnline),
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function searchUsers(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const raw = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const filter: Record<string, unknown> = {};

    if (raw) {
      const safe = escapeRegex(raw.slice(0, 60));
      filter.$or = [
        { username: { $regex: safe, $options: 'i' } },
        { displayName: { $regex: safe, $options: 'i' } },
        { interests: { $regex: safe, $options: 'i' } },
      ];
    }

    const users = await User.find(filter).sort({ followersCount: -1, createdAt: -1 }).limit(24).lean();
    let followingSet = new Set<string>();

    if (req.userId) {
      const follows = await Follow.find({
        follower: req.userId,
        following: { $in: users.map((u) => u._id) },
      })
        .select('following')
        .lean();
      followingSet = new Set(follows.map((f) => String(f.following)));
    }

    res.json({
      users: users.map((u) => ({
        ...serializeUser(u),
        isOnline: isUserOnline(String(u._id)) || Boolean(u.isOnline),
        isFollowing: followingSet.has(String(u._id)),
        isSelf: req.userId ? String(u._id) === req.userId : false,
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function discoverUsers(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.userId) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }

    const parsed = discoverSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid filter parameters.' });
      return;
    }

    const viewer = await User.findById(req.userId).select('+heightCm +heightUnit +lifestylePreferences').lean();
    if (!viewer) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const viewerCompletion = computeServerCompletion(viewer);
    if (viewerCompletion.profileCompletion < 100) {
      res.status(403).json({ error: 'Complete your profile to 100% to unlock Clikzy Filters.' });
      return;
    }

    const viewerAge = calculateAge(new Date(viewer.dateOfBirth));
    const viewerIsMinor = viewerAge < 18;
    const minBound = viewerIsMinor ? 13 : 18;
    const maxBound = viewerIsMinor ? 17 : 100;

    let ageMin = parsed.data.ageMin !== null ? Math.max(minBound, Math.min(maxBound, parsed.data.ageMin)) : null;
    let ageMax = parsed.data.ageMax !== null ? Math.max(minBound, Math.min(maxBound, parsed.data.ageMax)) : null;
    if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
      [ageMin, ageMax] = [ageMax, ageMin];
    }

    // Minor privacy protection: height filtering is completely disabled for users under 18
    let heightMinCm: number | null = viewerIsMinor ? null : parsed.data.heightMinCm;
    let heightMaxCm: number | null = viewerIsMinor ? null : parsed.data.heightMaxCm;
    if (heightMinCm !== null && heightMaxCm !== null && heightMinCm > heightMaxCm) {
      [heightMinCm, heightMaxCm] = [heightMaxCm, heightMinCm];
    }
    const useHeightFilter = !viewerIsMinor && (heightMinCm !== null || heightMaxCm !== null);

    const countrySet = new Set(parsed.data.countries.map((c) => c.toLowerCase()));
    const hobbySet = new Set(parsed.data.hobbies.map((h) => h.toLowerCase()));
    const musicSet = new Set(parsed.data.musicTaste.map((m) => m.toLowerCase()));
    const lifestyleSet = new Set(parsed.data.lifestylePreferences.map((l) => l.toLowerCase()));
    const term = parsed.data.searchQuery.toLowerCase();

    // Select private fields strictly for server-side filtering; NEVER returned in serializeUser(candidate, false)
    const candidates = await User.find({ _id: { $ne: req.userId } })
      .select('+heightCm +lifestylePreferences')
      .limit(200)
      .lean();

    const follows = await Follow.find({
      follower: req.userId,
      following: { $in: candidates.map((u) => u._id) },
    })
      .select('following')
      .lean();
    const followingSet = new Set(follows.map((f) => String(f.following)));

    const results = [];
    for (const candidate of candidates) {
      const candidateAge = calculateAge(new Date(candidate.dateOfBirth));
      const candidateIsMinor = candidateAge < 18;
      if (candidateIsMinor !== viewerIsMinor) continue;

      if (term) {
        const hit =
          candidate.username.toLowerCase().includes(term) ||
          candidate.displayName.toLowerCase().includes(term) ||
          (candidate.country || '').toLowerCase().includes(term) ||
          (candidate.hobbies || []).some((h) => h.toLowerCase().includes(term)) ||
          (candidate.musicTaste || []).some((m) => m.toLowerCase().includes(term));
        if (!hit) continue;
      }

      const matchedCountry =
        countrySet.size > 0 && countrySet.has((candidate.country || '').trim().toLowerCase());
      if (countrySet.size > 0 && !matchedCountry) continue;

      if (ageMin !== null && candidateAge < ageMin) continue;
      if (ageMax !== null && candidateAge > ageMax) continue;

      // Hard private filter on height (never exposed, never used to rank or compare users)
      if (useHeightFilter) {
        const candidateHeight =
          typeof candidate.heightCm === 'number' && Number.isFinite(candidate.heightCm) ? candidate.heightCm : null;
        if (candidateHeight === null) continue;
        if (heightMinCm !== null && candidateHeight < heightMinCm) continue;
        if (heightMaxCm !== null && candidateHeight > heightMaxCm) continue;
      }

      const matchedHobbies =
        hobbySet.size > 0 ? (candidate.hobbies || []).filter((h) => hobbySet.has(h.trim().toLowerCase())) : [];
      const matchedMusicTaste =
        musicSet.size > 0 ? (candidate.musicTaste || []).filter((m) => musicSet.has(m.trim().toLowerCase())) : [];
      // Match lifestyle privately on the server; NEVER expose raw lifestylePreferences in response
      const matchedLifestyleCount =
        lifestyleSet.size > 0
          ? (candidate.lifestylePreferences || []).filter((l) => lifestyleSet.has(l.trim().toLowerCase())).length
          : 0;

      const hasSoftFilter = hobbySet.size > 0 || musicSet.size > 0 || lifestyleSet.size > 0;
      if (hasSoftFilter && matchedHobbies.length === 0 && matchedMusicTaste.length === 0 && matchedLifestyleCount === 0) {
        continue;
      }

      // Height is intentionally excluded from matchScore so users are never ranked by height
      const matchScore =
        (matchedCountry ? 1 : 0) + matchedHobbies.length + matchedMusicTaste.length + matchedLifestyleCount;

      results.push({
        user: {
          ...serializeUser(candidate, false),
          isOnline: isUserOnline(String(candidate._id)) || Boolean(candidate.isOnline),
          isFollowing: followingSet.has(String(candidate._id)),
          isSelf: false,
        },
        matchScore,
        matchedCountry,
        matchedHobbies,
        matchedMusicTaste,
        matchedLifestyleCount,
      });
    }

    results.sort((a, b) => b.matchScore - a.matchScore || b.user.followersCount - a.user.followersCount);

    res.json({
      results,
      lifestyleServerFiltered: true,
      heightServerFiltered: true,
    });
  } catch (err) {
    next(err);
  }
}
