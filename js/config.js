/* BCPL site settings.
   API_URL: paste the Google Apps Script Web App URL here after deploying Code.gs
   (it ends in /exec). While it is empty the site runs in preview mode: bookings are
   kept in this browser only and the page says so plainly. */
window.BCPL_CONFIG = {
  API_URL: "https://script.google.com/macros/s/AKfycbxy7mKYrEn_-CCYgHqledrXzYV6jZLsrXXGaeGiWizw-UYgPio3mA4lk9HOIoIanniB/exec",
  lab: {
    name: "Bharat Clinical Pathlab",
    name_hi: "भारत क्लिनिकल पैथलैब",
    short: "BCPL",
    phone: "9111390999",
    whatsapp: "919111390999",
    email: "bcplambikapur@gmail.com",
    address_en: "Near District Hospital, Manipur Complex, Shop No. 10, Ambikapur, Surguja, Chhattisgarh 497001",
    address_hi: "ज़िला अस्पताल के पास, मणिपुर कॉम्प्लेक्स, दुकान नं. 10, अंबिकापुर, सरगुजा, छत्तीसगढ़ 497001",
    maps_query: "Bharat Clinical Pathlab, Manipur Complex, near District Hospital, Ambikapur 497001"
  },
  /* Defaults used until the Sheet's Config_Slots tab answers. */
  slots: ["06:30-07:30","07:30-08:30","08:30-09:30","09:30-10:30","10:30-12:00","12:00-14:00","14:00-16:00","16:00-18:00","18:00-20:00"],
  fasting_slots: ["06:30-07:30","07:30-08:30","08:30-09:30"],
  max_bookings_per_slot: 4,
  lead_time_hours: 1,
  booking_days_ahead: 7,
  serviceable_pincodes: ["497001"],
  collection_fee_inr: 0,
  upi_vpa: "9111390999@upi",
  upi_payee_name: "Bharat Clinical Pathlab",
  /* Optional Google Analytics 4 ID. Left empty: no analytics and no consent card. */
  ANALYTICS_ID: ""
};
