import { useState } from 'react';
import { PAY } from '@/config/payments';
import { ChevronDown, ChevronUp, HelpCircle } from 'lucide-react';
import { Card } from '../components/ui/Card';

const FAQ = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  // Keep in step with seo/src/lib/constants.ts FAQS — facts only, each backed by the code
  const faqs = [
    {
      question: 'How do I book a fundi or service provider on Dumuwaks?',
      answer: 'Describe what you need and choose a provider and a time, on the web or by sending BOOK on WhatsApp to +254 799 954 672. ' + PAY.whenAccepted,
    },
    {
      question: 'What happens to my money if something goes wrong?',
      answer: PAY.wrong,
    },
    {
      question: 'How do I choose who to book?',
      answer: 'Each provider has a profile with their skills, ratings from customers who booked them, finished jobs and prices. An “ID checked” badge means our staff compared their ID with their face; no badge means we have not. You can also set your preferences to show only technicians with the badge.',
    },
    {
      question: 'What payment methods does Dumuwaks accept?',
      answer: PAY.methods,
    },
    {
      question: 'What if I\'m not satisfied with the work?',
      answer: PAY.unhappy,
    },
    {
      question: 'How much does Dumuwaks charge?',
      answer: 'Customers pay the price agreed with the provider, nothing added. Dumuwaks takes a 7.5% platform fee (plus VAT) from the technician\'s payment.',
    },
    {
      question: 'Can I cancel a booking?',
      answer: PAY.cancel,
    },
    {
      question: 'Can I get help urgently?',
      answer: 'Mark the job urgent when you book and we look for someone available today. Whether someone can come depends on providers near you; you\'ll see who accepts before you pay.',
    },
    {
      question: 'How do I offer my services on Dumuwaks?',
      answer: 'Sign up and choose “Offer my services”: any skill or trade is welcome, and you choose what customers call you (fundi, pro, service provider, technician or your own word). Complete your profile with your skills, service areas and rates, and add your M-Pesa or bank payout details. Joining is free; Dumuwaks takes a 7.5% fee plus VAT from completed jobs.',
    },
    {
      question: 'Where does Dumuwaks work?',
      answer: 'You can book anywhere in Kenya. Whether a provider is available depends on who is registered near you — you\'ll see who can take the job when you book.',
    },
    {
      question: 'How quickly can I get someone?',
      answer: 'It depends on who is available near you and when they accept. You\'ll get a WhatsApp message as soon as a provider accepts your job.',
    },
    {
      question: 'What services does Dumuwaks offer?',
      answer: 'Plumbing, electrical work, carpentry, masonry, painting, AC and fridge repair, welding, and other repairs.',
    },
  ];

  return (
    <div className="min-h-screen bg-surface-100 py-8">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-12">
          <div className="flex justify-center mb-4">
            <div className="bg-primary-900/30 p-4 rounded-full">
              <HelpCircle className="h-12 w-12 text-primary-600" />
            </div>
          </div>
          <h1 className="text-4xl font-bold text-ink mb-4">
            Frequently Asked Questions
          </h1>
          <p className="text-ink-muted">
            Find answers to common questions about Dumuwaks
          </p>
        </div>

        {/* FAQ List */}
        <div className="space-y-4">
          {faqs.map((faq, index) => (
            <Card key={index} className="overflow-hidden">
              <button
                onClick={() => setOpenIndex(openIndex === index ? null : index)}
                className="w-full p-6 text-left flex items-center justify-between hover:bg-surface-300 transition-colors"
              >
                <h3 className="text-lg font-semibold text-ink pr-4">
                  {faq.question}
                </h3>
                {openIndex === index ? (
                  <ChevronUp className="h-5 w-5 text-primary-600 flex-shrink-0" />
                ) : (
                  <ChevronDown className="h-5 w-5 text-ink-muted flex-shrink-0" />
                )}
              </button>
              {openIndex === index && (
                <div className="px-6 pb-6">
                  <p className="text-ink-muted">
                    {faq.answer}
                  </p>
                </div>
              )}
            </Card>
          ))}
        </div>

        {/* Still Have Questions */}
        <Card className="mt-12 p-8 bg-surface-200 text-center">
          <h2 className="text-2xl font-bold text-ink mb-4">
            Still have questions?
          </h2>
          <p className="text-ink-muted mb-6">
            We're here to help! Contact our support team anytime.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <a
              href="/support"
              className="bg-primary-600 text-on-lumen px-6 py-3 rounded-lg font-semibold hover:bg-primary-700 transition-colors"
            >
              Contact Support
            </a>
            <a
              href="/whatsapp-support"
              className="bg-green-600 text-on-lumen px-6 py-3 rounded-lg font-semibold hover:bg-green-700 transition-colors"
            >
              WhatsApp Us
            </a>
          </div>
        </Card>
      </div>
    </div>
  );
};

export default FAQ;
