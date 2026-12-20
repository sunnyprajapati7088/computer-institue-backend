import type { CourseCategory } from "../enums";

export interface CourseSeed {
  slug: string;
  name: string;
  nameHi: string;
  category: CourseCategory;
  durationMonths: number;
  fee: number;
  popular: boolean;
  description: string;
  syllabus: string[];
}

/** The 13 courses on the site123 site, in its order. Used as DB seed and as build-time fallback. */
export const COURSES: CourseSeed[] = [
  { slug: "c-c", name: "C, C++", nameHi: "सी, सी++", category: "PROGRAMMING", durationMonths: 6, fee: 5000, popular: true,
    description: "Learn the foundations of programming with C and object-oriented programming with C++ — ideal for students and competitions.",
    syllabus: ["Programming logic and flowcharts", "C basics, data types and loops", "Functions, arrays and pointers", "Structures and file handling", "C++ classes and objects", "Inheritance and polymorphism"] },
  { slug: "coreldraw", name: "CorelDRAW", nameHi: "कोरल ड्रॉ", category: "DESIGN", durationMonths: 3, fee: 3000, popular: true,
    description: "Vector design for visiting cards, stamp designs, banners and shop branding.",
    syllabus: ["CorelDRAW interface and tools", "Shapes, curves and nodes", "Visiting cards and banners", "Stamp and logo design", "Print-ready output"] },
  { slug: "photoshop", name: "Photoshop", nameHi: "फोटोशॉप", category: "DESIGN", durationMonths: 3, fee: 3000, popular: true,
    description: "Photo editing, retouching and design for shop boards, social media and printing.",
    syllabus: ["Photoshop interface and tools", "Photo editing and retouching", "Layers, masks and selection", "Text effects and posters", "Social media and print design"] },
  { slug: "web-designing", name: "Web Designing", nameHi: "वेब डिज़ाइनिंग", category: "DESIGN", durationMonths: 6, fee: 6000, popular: true,
    description: "Design and build modern websites with HTML, CSS and JavaScript, plus responsive layout and hosting basics.",
    syllabus: ["HTML5 structure", "CSS3 styling and layout", "Responsive design", "JavaScript basics", "Domain, hosting and publishing", "Live website project"] },
  { slug: "data-entry", name: "Data Entry", nameHi: "डेटा एंट्री", category: "TYPING", durationMonths: 2, fee: 1500, popular: true,
    description: "Train for data-entry and back-office jobs with fast, accurate typing and spreadsheet skills.",
    syllabus: ["Typing speed and accuracy", "MS Excel data handling", "Data cleaning and formatting", "Copy typing from documents", "Practical work simulations"] },
  { slug: "hindi-english-typing", name: "Hindi & English Typing", nameHi: "हिंदी एवं अंग्रेजी टाइपिंग", category: "TYPING", durationMonths: 3, fee: 1200, popular: true,
    description: "Build speed and accuracy for government typing tests and office work in both Hindi and English.",
    syllabus: ["Correct finger placement", "English typing speed building", "Hindi (Kruti Dev / Mangal) typing", "Timed practice tests", "Government exam patterns"] },
  { slug: "ms-office", name: "MS Office", nameHi: "एमएस ऑफिस", category: "BASIC", durationMonths: 3, fee: 2000, popular: false,
    description: "Become productive with Word, Excel and PowerPoint — the everyday tools needed in every office and business.",
    syllabus: ["MS Word documents and formatting", "MS Excel basics and calculations", "MS PowerPoint presentations", "Printing and file management", "Practical office tasks"] },
  { slug: "advanced-excel", name: "Advanced Excel", nameHi: "एडवांस्ड एक्सेल", category: "ACCOUNTING", durationMonths: 2, fee: 2500, popular: false,
    description: "Master spreadsheets for office work and analysis with advanced formulas, charts, pivot tables and dashboards.",
    syllabus: ["Excel essentials and shortcuts", "Advanced formulas and functions", "Data sorting, filtering and validation", "Pivot tables and charts", "Conditional formatting", "Dashboards and printing"] },
  { slug: "tally-prime-with-gst", name: "Tally Prime with GST", nameHi: "टैली प्राइम विद जीएसटी", category: "ACCOUNTING", durationMonths: 3, fee: 3500, popular: false,
    description: "Learn practical accounting with Tally Prime including GST billing, inventory and payroll for shops and businesses.",
    syllabus: ["Accounting fundamentals", "Tally Prime interface and masters", "Ledgers and vouchers", "GST setup, invoicing and returns", "Inventory and stock management", "Payroll and reports"] },
  { slug: "ccc-course-on-computer-concepts", name: "CCC (Course on Computer Concepts)", nameHi: "सीसीसी (कंप्यूटर अवधारणा पाठ्यक्रम)", category: "CERTIFICATE", durationMonths: 3, fee: 2500, popular: false,
    description: "Prepares you for government and bank job computer literacy requirements, aligned with the popular CCC syllabus.",
    syllabus: ["Computer fundamentals", "GUI based operating system", "Word processing, spreadsheet and presentation", "Internet and WWW", "Digital financial services", "Communication and collaboration"] },
  { slug: "adca-advanced-diploma-in-computer-applications", name: "ADCA (Advanced Diploma in Computer Applications)", nameHi: "एडीसीए (एडवांस्ड डिप्लोमा)", category: "DIPLOMA", durationMonths: 12, fee: 7000, popular: false,
    description: "Our most complete programme, adding design, accounting and programming to the full office syllabus for a strong career start.",
    syllabus: ["Everything in DCA", "Tally Prime with GST", "Graphic design with Photoshop and CorelDRAW", "Web designing basics", "Programming with C and C++", "Final project and viva"] },
  { slug: "dca-diploma-in-computer-applications", name: "DCA (Diploma in Computer Applications)", nameHi: "डीसीए (कंप्यूटर एप्लीकेशन डिप्लोमा)", category: "DIPLOMA", durationMonths: 6, fee: 4000, popular: false,
    description: "A complete diploma covering office software, typing, internet and accounting basics for office and data-entry jobs.",
    syllabus: ["Computer fundamentals and Windows", "MS Word, MS Excel and MS PowerPoint", "Internet and email", "Typing practice (Hindi and English)", "Introduction to Tally and accounting", "Project work"] },
  { slug: "basic-computer", name: "Basic Computer", nameHi: "बेसिक कंप्यूटर", category: "BASIC", durationMonths: 3, fee: 1500, popular: false,
    description: "A starter course for absolute beginners covering computer fundamentals, Windows, files and folders, internet and email.",
    syllabus: ["Introduction to computers and hardware", "Windows operating system basics", "Files, folders and storage", "Typing practice", "Internet browsing and search", "Email and online forms"] },
];

export const durationLabel = (months: number): string => `${months} ${months === 1 ? "Month" : "Months"}`;
