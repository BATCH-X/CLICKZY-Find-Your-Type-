import type {
  ChatMessage,
  CommentItem,
  ConversationItem,
  NotificationItem,
  PostItem,
  UserProfile,
} from '../../types/index.ts';
import { apiRequest } from '../api.ts';
import type { DataServiceContract, UserSettingsPayload } from './types.ts';

/**
 * Pluggable REST adapter backed by the Express + Mongoose + MongoDB Atlas server in /server.
 * Inactive while VITE_DATA_PROVIDER=firebase (default).
 * To cut over to MongoDB Atlas in the future, deploy /server with MONGODB_URI and set
 * VITE_DATA_PROVIDER=mongodb (+ VITE_API_URL / VITE_SOCKET_URL).
 */
export const restApiAdapter: DataServiceContract = {
  provider: 'mongodb',

  async getCurrentUserProfile() {
    const res = await apiRequest<{ user: UserProfile }>('/api/auth/me');
    return res.user;
  },

  async getProfileByUsername(username) {
    return apiRequest<{ user: UserProfile; isSelf: boolean; isFollowing: boolean }>(
      `/api/users/${encodeURIComponent(username)}`
    );
  },

  async updateProfile(_uid, payload) {
    const res = await apiRequest<{ user: UserProfile }>('/api/users/me', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return res.user;
  },

  async changeUsername(_uid, _oldUsername, newUsername) {
    return apiRequest<{ user: UserProfile; updatedReferences: Record<string, number> }>(
      '/api/users/me/username',
      {
        method: 'PUT',
        body: JSON.stringify({ username: newUsername }),
      }
    );
  },

  async uploadAvatar(_uid, file) {
    const formData = new FormData();
    formData.append('avatar', file);
    const res = await apiRequest<{ user: UserProfile }>('/api/users/me/avatar', {
      method: 'POST',
      body: formData,
      isFormData: true,
    });
    return res.user;
  },

  async toggleFollow(_actor, targetId) {
    return apiRequest<{ isFollowing: boolean; followersCount: number }>(`/api/users/${targetId}/follow`, {
      method: 'POST',
    });
  },

  async getSuggestions() {
    const res = await apiRequest<{ users: UserProfile[] }>('/api/users/suggestions');
    return res.users || [];
  },

  async searchUsers(query) {
    const res = await apiRequest<{ users: UserProfile[] }>(
      `/api/users/search?q=${encodeURIComponent(query.trim())}`
    );
    return res.users || [];
  },

  async discoverUsers(_viewer, filters) {
    return apiRequest('/api/users/discover', {
      method: 'POST',
      body: JSON.stringify(filters),
    });
  },

  async getUserSettings() {
    return {
      emailNotifications: true,
      messageNotifications: true,
      privateProfile: false,
      showActivityStatus: true,
      theme: 'system',
    };
  },

  async updateUserSettings(_uid, payload: UserSettingsPayload) {
    return payload;
  },

  async setPresence() {
    // Handled automatically by Socket.IO presence events when on REST/MongoDB mode
  },

  async deleteAccount(_uid, options) {
    options?.onProgress?.('Deleting account and associated data...');
    await apiRequest('/api/auth/me', {
      method: 'DELETE',
      body: JSON.stringify({ password: options?.password || '' }),
    });
  },

  async getFeed({ mode, query = '', limit = 25 }) {
    const q = query ? `&q=${encodeURIComponent(query.trim())}` : '';
    const res = await apiRequest<{ posts: PostItem[] }>(`/api/posts?mode=${mode}${q}&limit=${limit}`);
    return res.posts || [];
  },

  async getUserPosts(username, tab) {
    const res = await apiRequest<{ posts: PostItem[] }>(
      `/api/posts/user/${encodeURIComponent(username)}?tab=${tab}`
    );
    return res.posts || [];
  },

  async getPostBySlugOrId(slugOrId) {
    const res = await apiRequest<{ post: PostItem }>(`/api/posts/${encodeURIComponent(slugOrId)}`);
    return res.post;
  },

  async createPost(_author, caption, mediaFile) {
    const formData = new FormData();
    formData.append('caption', caption.trim());
    const singleFile = Array.isArray(mediaFile) ? mediaFile[0] : mediaFile;
    if (singleFile) formData.append('media', singleFile);
    const res = await apiRequest<{ post: PostItem }>('/api/posts', {
      method: 'POST',
      body: formData,
      isFormData: true,
    });
    return res.post;
  },

  async updatePost(postId, caption) {
    const res = await apiRequest<{ post: PostItem }>(`/api/posts/${postId}`, {
      method: 'PUT',
      body: JSON.stringify({ caption: caption.trim() }),
    });
    return res.post;
  },

  async deletePost(postId) {
    await apiRequest(`/api/posts/${postId}`, { method: 'DELETE' });
  },

  async toggleLike(_actor, post) {
    return apiRequest<{ isLiked: boolean; likesCount: number }>(`/api/posts/${post.id}/like`, {
      method: 'POST',
    });
  },

  async toggleRepost(_actor, post) {
    return apiRequest<{ isReposted: boolean; repostsCount: number }>(`/api/posts/${post.id}/repost`, {
      method: 'POST',
    });
  },

  async getComments(postId) {
    const res = await apiRequest<{ comments: CommentItem[] }>(`/api/posts/${postId}/comments`);
    return res.comments || [];
  },

  async addComment(_actor, post, content) {
    return apiRequest<{ comment: CommentItem; commentsCount: number }>(`/api/posts/${post.id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content: content.trim() }),
    });
  },

  async deleteComment(_postId, commentId) {
    return apiRequest<{ commentsCount: number }>(`/api/posts/comments/${commentId}`, {
      method: 'DELETE',
    });
  },

  async sharePostToUser(_actor, post, recipientId, note) {
    return apiRequest<{ conversationId: string }>(`/api/posts/${post.id}/share`, {
      method: 'POST',
      body: JSON.stringify({ recipientId, note: note.trim() }),
    });
  },

  async getConversations() {
    const res = await apiRequest<{ conversations: ConversationItem[] }>('/api/messages/conversations');
    return res.conversations || [];
  },

  async getOrCreateConversation(_uid, peerId) {
    const res = await apiRequest<{ conversation: ConversationItem }>('/api/messages/conversations', {
      method: 'POST',
      body: JSON.stringify({ peerId }),
    });
    return res.conversation;
  },

  async getMessages(conversationId) {
    const res = await apiRequest<{ messages: ChatMessage[] }>(
      `/api/messages/conversations/${conversationId}/messages`
    );
    return res.messages || [];
  },

  async sendMessage(_sender, conversation, text, mediaFile) {
    const formData = new FormData();
    formData.append('text', text.trim());
    if (mediaFile) formData.append('media', mediaFile);
    const res = await apiRequest<{ message: ChatMessage }>(
      `/api/messages/conversations/${conversation.id}/messages`,
      { method: 'POST', body: formData, isFormData: true }
    );
    return res.message;
  },

  async markConversationRead(conversationId) {
    await apiRequest(`/api/messages/conversations/${conversationId}/read`, { method: 'POST' });
  },

  async getNotifications() {
    return apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications');
  },

  async getUnreadNotificationCount() {
    const res = await apiRequest<{ unreadCount: number }>('/api/notifications/unread-count');
    return res.unreadCount || 0;
  },

  async markNotificationRead(notificationId) {
    await apiRequest(`/api/notifications/${notificationId}/read`, { method: 'POST' });
  },

  async markAllNotificationsRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
  },
};
