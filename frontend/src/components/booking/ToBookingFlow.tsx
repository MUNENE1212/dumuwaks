import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/** /booking/create and /book are old addresses: send them to the one booking flow, keeping state and query. */
const ToBookingFlow: React.FC = () => {
  const { search, state } = useLocation();
  return <Navigate to={`/booking-flow${search}`} state={state} replace />;
};

export default ToBookingFlow;
