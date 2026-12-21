import axios from '@/lib/axios';

export type IdState = 'none' | 'pending' | 'approved' | 'rejected';
export type StepKey = 'email' | 'work' | 'area' | 'id' | 'payout';
export type PhotoSide = 'front' | 'back' | 'selfie';
export const PHOTO_SIDES: PhotoSide[] = ['front', 'back', 'selfie'];

export interface Progress {
  steps: Record<StepKey, boolean>;
  id: { state: IdState; reason?: string; sentAt?: string };
}
export interface IdCheckRow {
  _id: string;
  status: 'pending' | 'approved' | 'rejected';
  sentAt: string;
  decidedAt?: string;
  decidedBy: string | null;
  reason?: string;
  technician: { _id: string; name: string; phoneNumber: string; work: string[]; area: string | null };
  photos: Record<PhotoSide, string> | null;
}
export interface LaunchRow {
  _id: string;
  name: string;
  phoneNumber: string;
  work: string[];
  area: string | null;
  id: IdState;
  source: string | null;
  missing: StepKey[];
}
export interface Readiness {
  technicians: number;
  withSkill: number;
  withLocation: number;
  idChecked: number;
  idCheckedNearRuiru: number;
  radiusKm: number;
}

const quiet = { quietErrors: true };
const get = async <T>(url: string): Promise<T> => (await axios.get(url, quiet)).data.data;

export const getProgress = () => get<Progress>('/kyc/me');
export const getIdChecks = (status: 'pending' | 'decided') => get<IdCheckRow[]>(`/kyc?status=${status}`);
export const getLaunchList = () => get<LaunchRow[]>('/admin/launch-list');
export const getReadiness = () => get<Readiness>('/admin/launch-readiness');
export const saveProfile = (userId: string, body: object) => axios.put(`/users/${userId}`, body, quiet);

export const getPhoto = async (link: string): Promise<Blob> => (await axios.get(link, { ...quiet, responseType: 'blob' })).data;
export const decideIdCheck = async (id: string, body: { approve: boolean; reason?: string }): Promise<string> =>
  (await axios.post(`/kyc/${id}/decision`, body, quiet)).data.message;

export async function sendIdPhotos(photos: Record<PhotoSide, Blob>, onProgress: (percent: number) => void): Promise<string> {
  const form = new FormData();
  PHOTO_SIDES.forEach((side) => form.append(side, photos[side], `${side}.jpg`));
  const res = await axios.post('/kyc', form, {
    ...quiet,
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 5 * 60 * 1000, // about 1 MB, on a slow phone connection
    onUploadProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
  });
  return res.data.message;
}

/** A phone photo is 3-8 MB. 1400 px is enough to read an ID, sends in seconds, and drops the photo's GPS data. */
export async function shrinkPhoto(file: Blob, max = 1400): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('photo'))), 'image/jpeg', 0.78));
}
