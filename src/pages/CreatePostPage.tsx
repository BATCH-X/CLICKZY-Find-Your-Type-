import { useNavigate } from 'react-router-dom';
import { PostComposer } from '../components/PostComposer.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';

export function CreatePostPage() {
  const navigate = useNavigate();

  return (
    <AppLayout>
      <div className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Create a post
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Share a photo, short video, or thought with the CLICKSY community.
          </p>
        </div>

        <SetupNotice />

        <PostComposer
          placeholder="Tell your circle what you've been making, thinking, or discovering..."
          onPostCreated={() => navigate('/')}
        />
      </div>
    </AppLayout>
  );
}
