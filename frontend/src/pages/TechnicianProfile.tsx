import React, { useEffect, useState } from 'react';
import RatingLabel from '@/components/common/RatingLabel';
import { Link, useParams, useNavigate } from 'react-router-dom';
import {
  MapPin,
  Star,
  Award,
  Briefcase,
  Clock,
  CheckCircle,
  Calendar,
  DollarSign,
  ArrowLeft,
  Shield,
} from 'lucide-react';
import Button from '@/components/ui/Button';
import Loading from '@/components/ui/Loading';
import { cn } from '@/lib/utils';
import axios from '@/lib/axios';
import { useAppSelector, useAppDispatch } from '@/store/hooks';
import { createConversation, fetchConversations } from '@/store/slices/messagingSlice';
import { fetchTechnicianGallery } from '@/store/slices/workGallerySlice';
import toast from 'react-hot-toast';
import { MessageCircle } from 'lucide-react';
import ReportPerson from '@/components/reports/ReportPerson';
import { getErrorMessage } from '@/lib/errorUtils';
import { WorkGalleryCarousel, WorkGalleryLightbox } from '@/components/workgallery';
import type { WorkGalleryImage } from '@/types/workGallery';
import VerifiedBadge from '@/components/common/VerifiedBadge';
import { providerLabel } from '@/lib/providerWords';

interface Technician {
  providerTitle?: string;
  businessName?: string;
  _id: string;
  firstName: string;
  lastName: string;
  email?: string;
  phoneNumber?: string;
  profilePicture?: string;
  bio?: string;
  rating: number;
  skills: Array<{
    category: string;
    proficiency: string;
    yearsOfExperience: number;
  }>;
  location?: {
    city?: string;
    county?: string;
  };
  availability?: {
    status: string;
  };
  hourlyRate?: number;
  yearsOfExperience?: number;
  completedJobs?: number;
  certifications?: Array<{
    name: string;
    issuer: string;
    year: number;
  }>;
  verification?: {
    isVerified: boolean;
    backgroundCheck: boolean;
    insurance: boolean;
  };
}

const TechnicianProfile: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { user } = useAppSelector((state) => state.auth);
  const { images: workGalleryImages, isLoading: isGalleryLoading } = useAppSelector(
    (state) => state.workGallery
  );

  const [technician, setTechnician] = useState<Technician | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasActiveBooking, setHasActiveBooking] = useState(false);
  const [isCheckingBooking, setIsCheckingBooking] = useState(true);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxInitialIndex, setLightboxInitialIndex] = useState(0);

  useEffect(() => {
    const fetchTechnician = async () => {
      try {
        setIsLoading(true);
        const response = await axios.get(`/users/${id}`);
        setTechnician(response.data.data);
      } catch (err: any) {
        setError(err.response?.data?.message || 'Could not load this profile');
      } finally {
        setIsLoading(false);
      }
    };

    const checkActiveBooking = async () => {
      try {
        setIsCheckingBooking(true);
        // Check if user has any active or past bookings with this technician
        const response = await axios.get(`/bookings`, {
          params: {
            technician: id,
            status: ['accepted', 'in_progress', 'completed'].join(','),
          },
        });

        const bookings = response.data.bookings || response.data.data || [];
        setHasActiveBooking(bookings.length > 0);
      } catch (err) {
        console.error('Error checking bookings:', err);
        setHasActiveBooking(false);
      } finally {
        setIsCheckingBooking(false);
      }
    };

    if (id) {
      fetchTechnician();
      if (user) {
        checkActiveBooking();
      } else {
        setIsCheckingBooking(false);
      }
      // Fetch work gallery
      dispatch(fetchTechnicianGallery(id));
    }
  }, [id, user, dispatch]);

  const getProfilePicture = () => {
    if (!technician) return '';
    return (
      technician.profilePicture ||
      `https://ui-avatars.com/api/?name=${technician.firstName}+${technician.lastName}&background=random`
    );
  };

  const handleSendMessage = async () => {
    if (!hasActiveBooking) {
      toast.error('Book first: messages open once you have a booking');
      return;
    }

    try {
      // Check if conversation already exists
      await dispatch(fetchConversations({ status: 'active' }));

      // Create or navigate to conversation
      const result = await dispatch(
        createConversation({
          type: 'booking',
          participants: [id!],
          booking: undefined, // Will be set by backend based on active booking
        })
      ).unwrap();

      toast.success('Opening conversation...');
      navigate('/messages');
    } catch (error: unknown) {
      console.error('Failed to create conversation:', error);
      toast.error(getErrorMessage(error, 'Failed to start conversation'));
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <Loading size="lg" text="Loading profile..." />
      </div>
    );
  }

  if (error || !technician) {
    return (
      <div className="mx-auto max-w-2xl">
        <div className="glass-card rounded-lg p-6 text-center">
          <h3 className="text-lg font-semibold text-error">Error Loading Profile</h3>
          <p className="mt-2 text-steel">{error || 'Profile not found'}</p>
          <Button
            variant="primary"
            className="mt-4 glass-button"
            onClick={() => navigate('/pros')}
          >
            Back to Search
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl">
      {/* Back Button */}
      <button
        onClick={() => navigate(-1)}
        className="mb-6 flex items-center text-steel hover:text-bone"
      >
        <ArrowLeft className="mr-2 h-4 w-4" />
        Back
      </button>

      {/* Header */}
      <div className="mb-6 glass-card rounded-lg p-6">
        <div className="flex items-start space-x-6">
          {/* Profile Picture */}
          <div className="relative">
            <img
              src={getProfilePicture()}
              alt={technician.firstName}
              className="h-32 w-32 rounded-full object-cover ring-4 ring-lumen/30"
            />
            {technician.availability?.status === 'available' && (
              <div className="absolute bottom-2 right-2 h-6 w-6 rounded-full border-4 border-line bg-success" />
            )}
          </div>

          {/* Info */}
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-3xl font-bold text-bone">
                  {technician.firstName} {technician.lastName}
                </h1>
                <p className="mt-1 text-ink-muted">
                  {providerLabel(technician.providerTitle)}
                  {technician.businessName ? ` · ${technician.businessName}` : ''}
                </p>
                <div className="mt-2 flex items-center space-x-4">
                  <RatingLabel rating={technician.rating} />
                  {technician.completedJobs && (
                    <div className="flex items-center space-x-1 text-steel">
                      <Briefcase className="h-4 w-4" />
                      <span>{technician.completedJobs} jobs completed</span>
                    </div>
                  )}
                  {technician.yearsOfExperience && (
                    <div className="flex items-center space-x-1 text-steel">
                      <Award className="h-4 w-4" />
                      <span>{technician.yearsOfExperience} years experience</span>
                    </div>
                  )}
                </div>
              </div>

              {technician.availability?.status === 'available' && (
                <div className="rounded-full bg-success-bg px-4 py-2 text-sm font-semibold text-success led-glow">
                  Available Now
                </div>
              )}
            </div>

            {/* Verified by Dumuwaks (ID checked) or not yet — always shown */}
            <div className="mt-4">
              <VerifiedBadge user={technician} size="md" />
            </div>

            {/* Bio */}
            {technician.bio && (
              <p className="mt-4 text-steel">{technician.bio}</p>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-6 flex space-x-3 border-t border-line pt-6">
          <Button
            variant="primary"
            size="lg"
            className="flex-1 glass-button"
            onClick={() => {
              const category = technician.skills?.[0]?.category;
              navigate(`/booking-flow?technician=${technician._id}${category ? `&category=${encodeURIComponent(category)}` : ''}`);
            }}
          >
            Book {technician.firstName}
          </Button>
          <Button
            variant="outline"
            size="lg"
            className="flex items-center space-x-2"
            onClick={handleSendMessage}
            disabled={!hasActiveBooking || isCheckingBooking}
            title={
              hasActiveBooking
                ? 'Send a message'
                : 'Book first: messages open once you have a booking'
            }
          >
            <MessageCircle className="h-4 w-4" />
            <span>Message</span>
          </Button>
        </div>

        {user && user._id !== technician._id && ['customer', 'corporate', 'technician'].includes(user.role) && (
          <ReportPerson targetUser={technician._id} name={technician.firstName} className="mt-3" />
        )}

        {/* Booking Required Notice */}
        {!isCheckingBooking && !hasActiveBooking && (
          <div className="mt-4 rounded-lg bg-warning-bg border border-warning/30 p-3 text-sm text-warning">
            <div className="flex items-start space-x-2">
              <Shield className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <p>
                For your safety, messages open once you have a booking with {technician.firstName}.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Details Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Skills */}
        <div className="glass-card rounded-lg p-6">
          <h2 className="mb-4 flex items-center text-lg font-bold text-bone">
            <Award className="mr-2 h-5 w-5 text-lumen-ink" />
            Skills & Expertise
          </h2>
          <div className="space-y-3">
            {technician.skills.map((skill, index) => (
              <div key={index} className="glass rounded-lg p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-bone">
                    {skill.category.replace('_', ' ')}
                  </span>
                  <span
                    className={cn('rounded-full px-3 py-1 text-xs font-semibold', {
                      'bg-success-bg text-success': skill.proficiency === 'expert',
                      'bg-info-bg text-lumen-ink': skill.proficiency === 'advanced',
                      'bg-warning-bg text-warning': skill.proficiency === 'intermediate',
                      'bg-surface-300 text-steel': skill.proficiency === 'beginner',
                    })}
                  >
                    {skill.proficiency}
                  </span>
                </div>
                {skill.yearsOfExperience > 0 && (
                  <p className="mt-1 text-sm text-steel">
                    {skill.yearsOfExperience} years experience
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Pricing & Availability */}
        <div className="space-y-6">
          {/* Pricing */}
          {technician.hourlyRate && (
            <div className="glass-card rounded-lg p-6">
              <h2 className="mb-4 flex items-center text-lg font-bold text-bone">
                <DollarSign className="mr-2 h-5 w-5 text-lumen-ink" />
                Pricing
              </h2>
              <div className="glass rounded-lg p-4">
                <div className="text-3xl font-bold text-lumen-ink">
                  KES {technician.hourlyRate}
                  <span className="text-lg text-steel">/hour</span>
                </div>
                <p className="mt-2 text-sm text-steel">
                  Final price may vary based on job complexity
                </p>
              </div>
            </div>
          )}

          {/* Contact Info */}
          <div className="glass-card rounded-lg p-6">
            <h2 className="mb-4 flex items-center text-lg font-bold text-bone">
              <MapPin className="mr-2 h-5 w-5 text-lumen-ink" />
              Location
            </h2>
            <div className="space-y-3">
              {technician.location?.city || technician.location?.county ? (
                <div className="flex items-center space-x-3 text-steel">
                  <MapPin className="h-4 w-4 text-steel" />
                  <span>{[technician.location.city, technician.location.county].filter(Boolean).join(', ')}</span>
                </div>
              ) : (
                <p className="text-steel">Location not specified</p>
              )}

              {/* Only show contact info if user has active booking */}
              {hasActiveBooking ? (
                <>
                  <div className="pt-3 border-t border-line">
                    <p className="text-sm text-steel">
                      Phone number and email are on{' '}
                      <Link to="/bookings" className="text-lumen-ink underline underline-offset-2">
                        your booking
                      </Link>
                      .
                    </p>
                  </div>
                </>
              ) : (
                <div className="pt-3 border-t border-line">
                  <div className="glass rounded-lg p-3 text-sm text-steel">
                    <div className="flex items-start space-x-2">
                      <Shield className="h-4 w-4 mt-0.5 flex-shrink-0" />
                      <p>
                        Contact information is protected. Book this technician to view their phone number and email.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Certifications */}
        {technician.certifications && technician.certifications.length > 0 && (
          <div className="glass-card rounded-lg p-6 md:col-span-2">
            <h2 className="mb-4 flex items-center text-lg font-bold text-bone">
              <Award className="mr-2 h-5 w-5 text-lumen-ink" />
              Certifications
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {technician.certifications.map((cert, index) => (
                <div key={index} className="glass rounded-lg p-4">
                  <h3 className="font-semibold text-bone">{cert.name}</h3>
                  <p className="mt-1 text-sm text-steel">
                    {cert.issuer} • {cert.year}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Work Gallery Section */}
      <div className="mt-6">
        <WorkGalleryCarousel
          images={workGalleryImages}
          isLoading={isGalleryLoading}
          technicianName={`${technician.firstName} ${technician.lastName}`}
          onImageClick={(image) => {
            setLightboxInitialIndex(workGalleryImages.findIndex((img) => img._id === image._id));
            setLightboxOpen(true);
          }}
        />
      </div>

      {/* Lightbox */}
      {lightboxOpen && (
        <WorkGalleryLightbox
          images={workGalleryImages}
          initialIndex={lightboxInitialIndex}
          isOpen={lightboxOpen}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  );
};

export default TechnicianProfile;
