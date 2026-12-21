import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Camera, Check, MapPin } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { fetchCurrentUser } from '@/store/slices/authSlice';
import AuthHelp from '@/components/auth/AuthHelp';
import { refreshCategories, useCategories } from '@/hooks/useCategories';
import { suggestCategory } from '@/services/service.service';
import { mailError as apiError } from '@/services/mail.service';
import { nearestTown, TOWN_GROUPS, TOWNS } from '@/config/towns';
import { getProgress, PHOTO_SIDES, saveProfile, sendIdPhotos, shrinkPhoto, type PhotoSide, type Progress } from '@/services/onboarding.service';

/**
 * After a technician makes an account: their work, their area, their ID.
 * Each step is saved on the server before the next opens, so someone who loses
 * signal or closes the phone comes back to the step they were on.
 */
type Step = 'work' | 'area' | 'id';
const STEPS: Step[] = ['work', 'area', 'id'];
const TITLES: Record<Step, string> = { work: 'What work do you do?', area: 'Where do you work?', id: 'Send your ID' };
const FAILED = 'That did not save. Check your connection and try again.';
const field = 'h-12 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-ink';

interface StepProps {
  userId: string;
  progress: Progress;
  onDone: () => Promise<void>;
}
interface SavedSkill {
  name: string;
  category: string;
  yearsOfExperience?: number;
}

const Problem: React.FC<{ text: string | null }> = ({ text }) => (text ? <p role="alert" className="text-body-sm text-fault-ink">{text}</p> : null);

const WorkStep: React.FC<StepProps> = ({ userId, onDone }) => {
  const saved = (useAppSelector((s) => s.auth.user) as { skills?: SavedSkill[] } | null)?.skills ?? [];
  const { options, label } = useCategories();
  const [picked, setPicked] = useState<string[]>(() => [...new Set(saved.map((s) => s.category))]);
  const [years, setYears] = useState(() => (saved[0]?.yearsOfExperience == null ? '' : String(saved[0].yearsOfExperience)));
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const extra = picked.filter((p) => !options.some((o) => o.value === p)).map((p) => ({ value: p, label: label(p) }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(years);
    if (!picked.length && other.trim().length < 2) return setProblem('Tap at least one kind of work.');
    if (years === '' || !(n >= 0 && n <= 60)) return setProblem('Enter how many years you have done it. 0 is fine.');
    setBusy(true);
    setProblem(null);
    try {
      let all = picked;
      if (other.trim().length >= 2) {
        const made = await suggestCategory(other.trim());
        all = [...new Set([...picked, made.slug])];
        setPicked(all);
        setOther('');
        await refreshCategories();
      }
      const kept = saved.filter((s) => all.includes(s.category)).map(({ name, category, yearsOfExperience }) => ({ name, category, yearsOfExperience: yearsOfExperience ?? n }));
      const added = all.filter((c) => !kept.some((k) => k.category === c)).map((c) => ({ name: label(c), category: c, yearsOfExperience: n }));
      await saveProfile(userId, { skills: [...kept, ...added] });
      await onDone();
    } catch (err) {
      setProblem(apiError(err, FAILED).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-5" noValidate>
      <fieldset>
        <legend className="mb-3 text-body-sm text-ink-muted">Tap everything you do. You can change it later.</legend>
        <div className="flex flex-wrap gap-2">
          {[...options, ...extra].map((o) => {
            const on = picked.includes(o.value);
            return (
              <label key={o.value} className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border px-3 text-body-sm focus-within:outline focus-within:outline-2 focus-within:outline-lumen ${on ? 'border-lumen bg-surface-300 text-ink' : 'border-line-strong text-ink-muted'}`}>
                <input type="checkbox" className="sr-only" checked={on} onChange={() => setPicked(on ? picked.filter((p) => p !== o.value) : [...picked, o.value])} />
                {on && <Check className="h-4 w-4 text-lumen-ink" aria-hidden="true" />}
                {o.label}
              </label>
            );
          })}
        </div>
      </fieldset>
      <label className="grid gap-1">
        <span className="text-body-sm font-medium text-ink">Not in the list? Type it</span>
        <input className={field} value={other} maxLength={60} onChange={(e) => setOther(e.target.value)} />
      </label>
      <label className="grid gap-1">
        <span className="text-body-sm font-medium text-ink">Years doing this work</span>
        <input className={`${field} max-w-[8rem] font-mono`} type="number" inputMode="numeric" min={0} max={60} value={years} onChange={(e) => setYears(e.target.value)} />
      </label>
      <Problem text={problem} />
      <button type="submit" className="btn btn-primary btn-lg w-full" disabled={busy}>
        {busy ? 'Saving…' : 'Save and continue'}
      </button>
    </form>
  );
};

const AreaStep: React.FC<StepProps> = ({ userId, onDone }) => {
  const [town, setTown] = useState('');
  const [busy, setBusy] = useState<'town' | 'phone' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (at: [number, number], address: string, city: string) => {
    try {
      await saveProfile(userId, { location: { coordinates: at, address, city } });
      await onDone();
    } catch (err) {
      setProblem(apiError(err, FAILED).message);
      setBusy(null);
    }
  };
  const fromPhone = () => {
    setProblem(null);
    if (!navigator.geolocation) return setProblem('This phone cannot share its location. Choose the nearest town.');
    setBusy('phone');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        // About 1 km: enough to match jobs, not enough to find someone's home
        const at: [number, number] = [Number(coords.longitude.toFixed(2)), Number(coords.latitude.toFixed(2))];
        const near = nearestTown(at);
        save(at, near.km < 5 ? near.name : `Near ${near.name}`, near.name);
      },
      () => {
        setBusy(null);
        setProblem('We could not get your location. Choose the nearest town instead.');
      },
      { timeout: 15000, maximumAge: 600000 }
    );
    return undefined;
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        const t = TOWNS.find((x) => x.name === town);
        if (!t) return setProblem('Choose a town.');
        setProblem(null);
        setBusy('town');
        save(t.at, t.name, t.name);
        return undefined;
      }}
    >
      <label className="grid gap-1">
        <span className="text-body-sm font-medium text-ink">Nearest town</span>
        <select className={field} value={town} onChange={(e) => setTown(e.target.value)}>
          <option value="">Choose…</option>
          {TOWN_GROUPS.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.towns.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <Problem text={problem} />
      <button type="submit" className="btn btn-primary btn-lg w-full" disabled={Boolean(busy)}>
        {busy === 'town' ? 'Saving…' : 'Save and continue'}
      </button>
      <button type="button" className="btn btn-outline btn-lg w-full" onClick={fromPhone} disabled={Boolean(busy)}>
        <MapPin className="mr-2 h-5 w-5" aria-hidden="true" />
        {busy === 'phone' ? 'Finding you…' : 'Use my phone’s location'}
      </button>
      <p className="text-body-sm text-ink-muted">Customers see the area, not your exact place.</p>
    </form>
  );
};

const PHOTOS: Record<PhotoSide, { title: string; hint: string; capture: 'environment' | 'user' }> = {
  front: { title: 'Front of your ID', hint: 'All four corners, no glare', capture: 'environment' },
  back: { title: 'Back of your ID', hint: 'All four corners, no glare', capture: 'environment' },
  selfie: { title: 'A photo of your face', hint: 'Good light, nothing covering it', capture: 'user' },
};

const IdStep: React.FC<StepProps> = ({ progress, onDone }) => {
  const [photos, setPhotos] = useState<Partial<Record<PhotoSide, { blob: Blob; url: string }>>>({});
  const [reading, setReading] = useState<PhotoSide | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const choose = async (side: PhotoSide, input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = ''; // the same file can be chosen again
    if (!file) return;
    setProblem(null);
    setReading(side);
    try {
      const blob = await shrinkPhoto(file);
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      setPhotos((p) => ({ ...p, [side]: { blob, url } }));
    } catch {
      setProblem('We could not open that photo. Take it again with the camera.');
    } finally {
      setReading(null);
    }
  };
  const ready = PHOTO_SIDES.every((s) => photos[s]);
  const send = async () => {
    setProblem(null);
    setPercent(0);
    try {
      await sendIdPhotos({ front: photos.front!.blob, back: photos.back!.blob, selfie: photos.selfie!.blob }, setPercent);
      await onDone();
    } catch (err) {
      const e = apiError(err, 'The photos did not arrive. Check your connection and tap Send again.');
      if (e.code === 'WAITING' || e.code === 'ALREADY_CHECKED') return onDone(); // an earlier try did arrive
      setProblem(e.message);
      setPercent(null);
    }
    return undefined;
  };

  return (
    <div className="grid gap-4">
      {progress.id.state === 'rejected' && (
        <p role="status" className="rounded-sm border border-line-strong bg-surface-300 p-3 text-body-sm text-ink">
          We need new photos: {progress.id.reason}
        </p>
      )}
      <p className="text-body-sm text-ink-muted">
        Your profile then says “ID checked”. Only DumuWaks staff can see these photos. We delete them 30 days after we decide.
      </p>
      <ul className="grid gap-3">
        {PHOTO_SIDES.map((side) => {
          const { title, hint, capture } = PHOTOS[side];
          const taken = photos[side];
          return (
            <li key={side}>
              <label className={`flex min-h-[72px] cursor-pointer items-center gap-3 rounded-sm border p-3 focus-within:outline focus-within:outline-2 focus-within:outline-lumen ${taken ? 'border-lumen' : 'border-line-strong'}`}>
                <input type="file" accept="image/*" capture={capture} className="sr-only" disabled={percent !== null} onChange={(e) => choose(side, e.target)} />
                {taken ? (
                  <img src={taken.url} alt="" className="h-12 w-16 shrink-0 rounded-sm object-cover" />
                ) : (
                  <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded-sm bg-surface-300">
                    <Camera className="h-5 w-5 text-ink-muted" aria-hidden="true" />
                  </span>
                )}
                <span>
                  <span className="block font-medium text-ink">{title}</span>
                  <span className="block text-body-sm text-ink-muted">{reading === side ? 'Reading…' : taken ? 'Tap to take it again' : hint}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <Problem text={problem} />
      <button type="button" className="btn btn-primary btn-lg w-full" onClick={send} disabled={!ready || percent !== null}>
        {percent === null ? 'Send' : `Sending… ${percent}%`}
      </button>
      <Link to="/dashboard" className="flex min-h-[44px] items-center justify-center text-body-sm text-lumen-ink underline underline-offset-2">
        Do this later
      </Link>
    </div>
  );
};

const JoinSteps: React.FC = () => {
  const dispatch = useAppDispatch();
  const user = useAppSelector((s) => s.auth.user);
  const [params, setParams] = useSearchParams();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      // The saved skills come with the user, so a second visit starts from them
      const [p] = await Promise.all([getProgress(), dispatch(fetchCurrentUser())]);
      setProgress(p);
    } catch {
      setFailed(true);
    }
  }, [dispatch]);
  useEffect(() => {
    load();
  }, [load]);

  const idOpen = progress && ['none', 'rejected'].includes(progress.id.state);
  const next = progress && (!progress.steps.work ? 'work' : !progress.steps.area ? 'area' : idOpen ? 'id' : null);
  const asked = params.get('step') as Step | null;
  const step = asked && STEPS.includes(asked) && (asked !== 'id' || idOpen) ? asked : next;
  useEffect(() => {
    if (step) heading.current?.focus();
  }, [step]);

  if (user && user.role !== 'technician') return <Navigate to="/dashboard" replace />;
  if (failed) {
    return (
      <div role="alert" className="mx-auto max-w-md px-4 py-10 text-center text-ink">
        <p>We could not load your progress. What you saved is safe.</p>
        <button type="button" className="btn btn-primary mt-4" onClick={load}>
          Try again
        </button>
      </div>
    );
  }
  if (!progress || !user) return <p className="py-16 text-center text-ink-muted">Loading…</p>;

  const done = async () => {
    await load();
    setParams({}, { replace: true }); // on to whatever is still missing
  };

  if (!step) {
    return (
      <div className="mx-auto max-w-md px-4 py-10">
        <h1 className="font-display text-2xl font-semibold text-ink">{progress.id.state === 'approved' ? 'You are all set' : 'ID sent. Thank you!'}</h1>
        <p className="mt-2 text-ink-muted">
          {progress.id.state === 'approved' ? 'Your profile says “ID checked”.' : 'A person will look at it and we will tell you.'}
          {!progress.steps.email && ' Now open the email we sent you and confirm your address, so customers can find you.'}
        </p>
        <Link to="/dashboard" className="btn btn-primary btn-lg mt-6 w-full">
          Go to my dashboard
        </Link>
      </div>
    );
  }

  const at = STEPS.indexOf(step);
  const Body = step === 'work' ? WorkStep : step === 'area' ? AreaStep : IdStep;
  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 sm:py-12">
      <p className="text-body-sm text-ink-muted">
        Step <span className="font-mono">{at + 2}</span> of <span className="font-mono">4</span>
      </p>
      <div aria-hidden="true" className="mt-2 grid grid-cols-4 gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-1 ${i <= at + 1 ? 'bg-lumen' : 'bg-surface-400'}`} />
        ))}
      </div>
      <h1 ref={heading} tabIndex={-1} className="mb-4 mt-5 font-display text-2xl font-semibold text-ink outline-none">
        {TITLES[step]}
      </h1>
      <Body key={step} userId={user._id} progress={progress} onDone={done} />
      <AuthHelp />
    </div>
  );
};

export default JoinSteps;
