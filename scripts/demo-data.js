'use strict';

/*
 * RU Bridge — demo data for LOCAL development and presentations only.
 *
 *   npm run demo-data              -> adds 88 fictional student accounts plus projects, posts, comments,
 *                                     clubs, events and messages (safe to run again: nothing is duplicated)
 *   npm run demo-data -- --remove  -> removes ONLY the generated demo accounts and their content
 *   npm run demo-data -- --list    -> prints the demo usernames (passwords follow the pattern below)
 *
 * Demo sign-in:  email  <username>@ru.com     password  1234#<username>
 *
 * Every generated account has users.is_demo = 1. That flag is visible only to Admins, lets Admins filter
 * and manage demo accounts, and lets this script remove them without touching real users.
 * The names are invented. The script refuses to run when NODE_ENV=production, and demo accounts cannot
 * sign in on a production server. Stop the server before running it.
 */
require('dotenv').config({ quiet: true });
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { loadConfig } = require('../src/config');
const { openDatabase, transaction } = require('../src/db/database');

const DEMO_COUNT = 88;
const DOMAIN = 'ru.com';

/* ---------- deterministic random numbers, so every run generates the same accounts ---------- */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = rng(20261206);
const pick = (list) => list[Math.floor(rand() * list.length)];
const pickSome = (list, n) => { const copy = [...list]; const out = []; while (out.length < n && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]); return out; };

/* ---------- fictional people ---------- */
const FIRST = ['Tanvir', 'Nafis', 'Rakib', 'Sakib', 'Imran', 'Fahim', 'Mahmud', 'Arif', 'Shuvo', 'Rifat', 'Zahid', 'Tamim', 'Sajid', 'Mehedi', 'Ashik', 'Nayeem', 'Shamim', 'Riyad', 'Tahsin', 'Labib', 'Ehsan', 'Junayed',
  'Nusrat', 'Tasnim', 'Sadia', 'Farzana', 'Jannat', 'Mahiya', 'Rumana', 'Sumaiya', 'Anika', 'Fariha', 'Tahmina', 'Lamia', 'Shirin', 'Raisa', 'Nabila', 'Afsana', 'Mim', 'Tanjila', 'Rafia', 'Ishrat', 'Puja', 'Ananya'];
const LAST = ['Ahmed', 'Hossain', 'Rahman', 'Islam', 'Karim', 'Chowdhury', 'Akter', 'Sultana', 'Haque', 'Uddin', 'Kabir', 'Alam', 'Sarkar', 'Mondal', 'Biswas', 'Talukder', 'Siddique', 'Jahan', 'Begum', 'Roy', 'Das', 'Paul', 'Molla', 'Sheikh', 'Bhuiyan', 'Miah'];
const SESSIONS = ['2019-20', '2020-21', '2021-22', '2022-23', '2023-24', '2024-25'];

/* Science & Engineering departments with realistic skills and interests. */
const DEPTS = {
  'Computer Science & Engineering': { code: 'CSE', skills: ['Python', 'Java', 'C++', 'machine learning', 'web development', 'React', 'SQL', 'data structures', 'PyTorch', 'computer vision'], interests: ['machine learning', 'Bangla NLP', 'computer vision', 'cybersecurity', 'software engineering', 'human-computer interaction'] },
  'Electrical & Electronic Engineering': { code: 'EEE', skills: ['circuit design', 'MATLAB', 'PCB design', 'Arduino', 'power systems', 'signal processing', 'Simulink'], interests: ['renewable energy', 'smart grids', 'embedded systems', 'power electronics', 'IoT'] },
  'Information & Communication Engineering': { code: 'ICE', skills: ['networking', 'embedded C', 'sensors', 'Python', 'wireless communication', 'Raspberry Pi', 'MATLAB'], interests: ['IoT', 'wireless networks', '5G', 'air quality', 'embedded systems'] },
  'Applied Chemistry & Chemical Engineering': { code: 'ACCE', skills: ['process simulation', 'lab safety', 'spectroscopy', 'Aspen HYSYS', 'titration'], interests: ['water treatment', 'green chemistry', 'polymers', 'industrial waste management'] },
  Physics: { code: 'PHY', skills: ['MATLAB', 'lab work', 'Python', 'thin-film deposition', 'LaTeX', 'data analysis'], interests: ['solar cells', 'renewable energy', 'materials science', 'astrophysics', 'quantum computing'] },
  Chemistry: { code: 'CHE', skills: ['chromatography', 'spectroscopy', 'organic synthesis', 'lab safety', 'data analysis'], interests: ['nanomaterials', 'green chemistry', 'water treatment', 'drug discovery'] },
  Mathematics: { code: 'MAT', skills: ['R', 'Python', 'mathematical modelling', 'LaTeX', 'numerical methods'], interests: ['mathematical modelling', 'cryptography', 'optimization', 'epidemiological modelling'] },
  Statistics: { code: 'STA', skills: ['R', 'SPSS', 'statistics', 'survey design', 'Python', 'data visualisation'], interests: ['survey methods', 'public health', 'data science', 'agricultural statistics'] },
  'Genetic Engineering & Biotechnology': { code: 'GEB', skills: ['PCR', 'gel electrophoresis', 'bioinformatics', 'cell culture', 'R'], interests: ['bioinformatics', 'plant biotechnology', 'genomics', 'agriculture technology'] },
  'Biochemistry & Molecular Biology': { code: 'BMB', skills: ['ELISA', 'protein purification', 'PCR', 'bioinformatics', 'lab safety'], interests: ['drug discovery', 'genomics', 'public health', 'nutrition'] },
  Microbiology: { code: 'MIC', skills: ['microbial culture', 'PCR', 'lab safety', 'antibiotic testing', 'data analysis'], interests: ['antimicrobial resistance', 'food safety', 'public health', 'water quality'] },
  'Environmental Science': { code: 'ENV', skills: ['GIS', 'field sampling', 'remote sensing', 'academic writing', 'R'], interests: ['air quality', 'climate change', 'river pollution', 'urban heat'] },
  'Geology & Mining': { code: 'GEM', skills: ['GIS', 'field mapping', 'remote sensing', 'petrology', 'AutoCAD'], interests: ['groundwater', 'arsenic contamination', 'natural hazards', 'mineral resources'] },
  Pharmacy: { code: 'PHR', skills: ['pharmacology', 'HPLC', 'formulation', 'literature review', 'statistics'], interests: ['drug discovery', 'antimicrobial resistance', 'public health', 'herbal medicine'] },
  Botany: { code: 'BOT', skills: ['plant taxonomy', 'field sampling', 'tissue culture', 'microscopy'], interests: ['plant biotechnology', 'biodiversity', 'agriculture technology', 'climate change'] },
  Zoology: { code: 'ZOO', skills: ['field surveys', 'microscopy', 'GIS', 'species identification'], interests: ['biodiversity', 'wildlife conservation', 'river ecology', 'entomology'] },
  Fisheries: { code: 'FSH', skills: ['aquaculture', 'water quality testing', 'field sampling', 'statistics'], interests: ['aquaculture', 'river ecology', 'food security', 'water quality'] }
};
const DEPT_NAMES = Object.keys(DEPTS);
const ROLES = ['Data analysis', 'Fieldwork', 'Writing', 'Literature review', 'Team lead', 'Lab work', 'Programming', 'Design', 'Presentation'];
const AVAIL = ['Weekends', 'Evenings after 6 pm', 'Weekdays after 3 pm', 'About 5 hours per week', 'Flexible', 'Friday and Saturday', ''];

function buildStudents() {
  const used = new Set();
  const students = [];
  let i = 0;
  while (students.length < DEMO_COUNT) {
    i += 1;
    const first = FIRST[(i * 7 + Math.floor(rand() * FIRST.length)) % FIRST.length];
    const last = pick(LAST);
    const username = `${first}${last.slice(0, 3)}${String(10 + Math.floor(rand() * 90))}`.toLowerCase();
    if (used.has(username) || username.length < 8) continue;
    used.add(username);
    const department = DEPT_NAMES[students.length % DEPT_NAMES.length];
    const d = DEPTS[department];
    const session = pick(SESSIONS);
    const interests = pickSome(d.interests, 2 + Math.floor(rand() * 2));
    const skills = pickSome(d.skills, 3 + Math.floor(rand() * 2));
    const roles = pickSome(ROLES, 1 + Math.floor(rand() * 2));
    const year = { '2019-20': 'final-year', '2020-21': 'fourth-year', '2021-22': 'third-year', '2022-23': 'second-year', '2023-24': 'second-year', '2024-25': 'first-year' }[session];
    const bios = [
      `${year[0].toUpperCase() + year.slice(1)} ${d.code} student interested in ${interests.join(' and ')}. Comfortable with ${skills.slice(0, 2).join(' and ')}.`,
      `I study ${department} and want to work on ${interests[0]} problems that matter for Bangladesh. Happy to help with ${roles[0].toLowerCase()}.`,
      `${d.code}, ${session}. Currently learning more about ${interests[interests.length - 1]}. Looking for a small research team.`,
      `Curious about ${interests[0]}. I have used ${skills[0]} in course projects and enjoy ${roles[roles.length - 1].toLowerCase()}.`
    ];
    students.push({
      username, email: `${username}@${DOMAIN}`, fullName: `${first} ${last}`, department, session,
      roll: `D${session.slice(2, 4)}${d.code}${String(students.length + 1).padStart(3, '0')}`,
      bio: pick(bios), interests, skills, roles, availability: pick(AVAIL)
    });
  }
  return students;
}

/* ---------- content (hand-written so the feed reads naturally) ---------- */
const PROJECTS = [
  ['Computer Science & Engineering', 'Bangla news summarisation dataset', 'Natural language processing', 'Collecting and annotating 5,000 Bangla news articles with short human-written summaries to evaluate summarisation models.', ['Bangla NLP', 'machine learning'], ['Python', 'annotation'], 'in_progress'],
  ['Information & Communication Engineering', 'Low-cost air-quality sensors for campus', 'Environmental monitoring', 'Building PM2.5 sensors with Raspberry Pi and comparing readings across halls, the library and the main road over one semester.', ['air quality', 'IoT'], ['sensors', 'Python', 'statistics'], 'in_progress'],
  ['Physics', 'Comparing rooftop solar panels in Rajshahi heat', 'Renewable energy', 'Logging output of monocrystalline and polycrystalline panels on the Physics building roof alongside temperature and haze data.', ['solar cells', 'renewable energy'], ['MATLAB', 'data analysis'], 'planning'],
  ['Geology & Mining', 'Mapping arsenic in tube-well water near Rajshahi', 'Groundwater', 'Sampling tube wells in three upazilas and mapping arsenic levels with GIS to identify safe-water gaps.', ['arsenic contamination', 'groundwater'], ['GIS', 'field sampling', 'water quality testing'], 'planning'],
  ['Microbiology', 'Antibiotic resistance in street-food bacteria', 'Antimicrobial resistance', 'Testing E. coli isolates from popular street-food stalls near campus for resistance to common antibiotics.', ['antimicrobial resistance', 'food safety'], ['microbial culture', 'antibiotic testing'], 'in_progress'],
  ['Statistics', 'Sleep habits and exam performance of hall residents', 'Public health', 'A survey of 400 students linking sleep duration, screen time and semester results, with recommendations for halls.', ['survey methods', 'public health'], ['survey design', 'R', 'statistics'], 'planning'],
  ['Electrical & Electronic Engineering', 'Smart energy meter for student halls', 'Smart grids', 'Designing a low-cost meter that shows each hall room its daily electricity use to encourage saving.', ['smart grids', 'embedded systems'], ['Arduino', 'PCB design', 'circuit design'], 'in_progress'],
  ['Genetic Engineering & Biotechnology', 'Drought-tolerance markers in local rice varieties', 'Plant biotechnology', 'Screening Barind-region rice varieties for genetic markers linked to drought tolerance.', ['plant biotechnology', 'genomics'], ['PCR', 'bioinformatics'], 'planning'],
  ['Environmental Science', 'Urban heat islands in Rajshahi city', 'Climate change', 'Using satellite land-surface temperature and field thermometers to find the hottest neighbourhoods and their tree cover.', ['urban heat', 'climate change'], ['remote sensing', 'GIS', 'R'], 'in_progress'],
  ['Pharmacy', 'Quality check of common paracetamol brands', 'Drug quality', 'Comparing dissolution and assay results of locally sold paracetamol brands using HPLC.', ['drug discovery', 'public health'], ['HPLC', 'formulation'], 'completed'],
  ['Fisheries', 'Water quality in Padma river fish landing sites', 'Aquaculture', 'Monthly testing of dissolved oxygen, pH and ammonia at four landing sites and linking results to fish catch.', ['river ecology', 'water quality'], ['water quality testing', 'field sampling'], 'planning'],
  ['Mathematics', 'Modelling dengue spread in Rajshahi division', 'Epidemiological modelling', 'An SIR-type model calibrated with public case data to explore the effect of early mosquito control.', ['epidemiological modelling', 'mathematical modelling'], ['Python', 'numerical methods'], 'planning'],
  ['Computer Science & Engineering', 'Mango leaf disease detection app', 'Computer vision', 'Training a mobile-friendly model that identifies common mango leaf diseases from photos taken by farmers.', ['computer vision', 'agriculture technology'], ['PyTorch', 'Python', 'computer vision'], 'in_progress'],
  ['Chemistry', 'Removing dye from textile wastewater with rice-husk carbon', 'Water treatment', 'Preparing activated carbon from rice husk and measuring how well it removes textile dyes.', ['water treatment', 'green chemistry'], ['spectroscopy', 'lab safety'], 'planning'],
  ['Zoology', 'Butterfly diversity on RU campus', 'Biodiversity', 'A year-long count of butterfly species along fixed campus routes to build a simple identification guide.', ['biodiversity', 'entomology'], ['species identification', 'field surveys'], 'in_progress'],
  ['Biochemistry & Molecular Biology', 'Iron deficiency among female students', 'Nutrition', 'Measuring haemoglobin levels and diet patterns among volunteer students with informed consent.', ['nutrition', 'public health'], ['ELISA', 'statistics'], 'planning'],
  ['Applied Chemistry & Chemical Engineering', 'Biogas from hall kitchen waste', 'Industrial waste management', 'Building a small digester to turn hall kitchen waste into biogas and measuring daily yield.', ['industrial waste management', 'green chemistry'], ['process simulation', 'lab safety'], 'planning'],
  ['Botany', 'Medicinal plants of the Barind tract', 'Biodiversity', 'Documenting medicinal plants used by local communities, with herbarium specimens and interviews.', ['biodiversity', 'herbal medicine'], ['plant taxonomy', 'field sampling'], 'completed']
];
const POSTS = [
  ['study-group', 'Physics', 'Thermodynamics study group before the midterm', 'Meeting in the seminar library on Tuesdays and Thursdays at 4 pm to solve past questions. Second-year students welcome.'],
  ['study-group', 'Statistics', 'R programming practice circle', 'We go through one small dataset every weekend. Beginners are very welcome — bring a laptop.'],
  ['study-group', 'Computer Science & Engineering', 'Data structures revision', 'Planning a 3-week revision of trees, graphs and dynamic programming. Who is in?'],
  ['study-group', 'Mathematics', 'Linear algebra problem sessions', 'Working through the Strang exercises chapter by chapter. Saturday mornings.'],
  ['study-group', 'Pharmacy', 'Pharmacology flashcards group', 'Sharing Anki decks for the autonomic drugs chapter. Message me to join the group.'],
  ['study-group', 'Microbiology', 'IELTS speaking partners', 'Looking for 2–3 people to practise IELTS speaking twice a week on campus.'],
  ['hackathon', 'Computer Science & Engineering', 'Team needed for the national hackathon in January', 'We have two developers and need a designer and someone good at presenting. Theme: smart agriculture.'],
  ['hackathon', 'Electrical & Electronic Engineering', 'Hardware hackathon — looking for a programmer', 'Building an IoT flood alarm. I handle the circuit; need someone comfortable with Python or C.'],
  ['hackathon', 'Information & Communication Engineering', 'Weekend mini-hackathon idea: campus bus tracker', 'Thinking of a 24-hour build of a live campus bus tracker. Interested people please comment.'],
  ['hackathon', 'Statistics', 'Data hackathon on public health data', 'Anyone joining the open-data health hackathon? I can handle the statistics side.'],
  ['hackathon', 'Mathematics', 'Need a teammate for an AI hackathon', 'Strong in maths and optimisation, looking for a coder to team up with.'],
  ['competition', 'Physics', 'Science olympiad volunteers and participants', 'The regional olympiad needs volunteers for the junior category. Also forming a practice group for the senior round.'],
  ['competition', 'Computer Science & Engineering', 'ICPC practice team — one spot open', 'We practise on Codeforces every Friday. Looking for a third member rated 1400+.'],
  ['competition', 'Environmental Science', 'Climate poster competition', 'Forming a team of three for the inter-university climate poster competition. Deadline is next month.'],
  ['competition', 'Pharmacy', 'Case competition on healthcare business', 'Need two teammates for a healthcare business case competition. Business or pharmacy background preferred.'],
  ['competition', 'Applied Chemistry & Chemical Engineering', 'Plant design competition team', 'Looking for teammates for the chemical plant design contest. Aspen experience helps.'],
  ['skills-services', 'Computer Science & Engineering', 'Skill swap: Python for spoken English', 'I can teach Python basics. In exchange I would like help practising spoken English.'],
  ['skills-services', 'Geology & Mining', 'I can teach GIS — want to learn LaTeX', 'Happy to show QGIS basics in two short sessions. Would love someone to help me with LaTeX for my thesis.'],
  ['skills-services', 'Statistics', 'Free help with SPSS and R for thesis students', 'If your thesis needs basic statistics, I can help on Fridays.'],
  ['skills-services', 'Botany', 'Swap: plant photography tips for Excel help', 'I take good field photos and can teach phone photography. Need someone to teach Excel pivot tables.'],
  ['skills-services', 'Electrical & Electronic Engineering', 'Arduino basics for beginners', 'Offering two free Arduino sessions in exchange for help designing a poster.'],
  ['skills-services', 'Biochemistry & Molecular Biology', 'Can help with lab report writing', 'Second-year students struggling with lab reports — I can review drafts. Looking to learn basic Python in return.'],
  ['research-project', 'Environmental Science', 'Anyone working on river pollution?', 'I am planning a small study on plastic waste in the Padma. Looking for people from Chemistry or Fisheries.'],
  ['research-project', 'Genetic Engineering & Biotechnology', 'Sharing a free bioinformatics course list', 'Collected a list of free courses on sequence analysis. Comment if you want the link.'],
  ['research-project', 'Mathematics', 'Need help understanding SIR models', 'Reading about epidemic models for a project. Can anyone recommend a beginner-friendly book?'],
  ['research-project', 'Chemistry', 'Lab safety training reminder', 'Department lab safety training is mandatory before using the instrument room. Check the notice board for dates.'],
  ['teammates', 'Fisheries', 'Looking for a statistics partner', 'Need someone to help analyse six months of water-quality data for a fisheries project.'],
  ['teammates', 'Zoology', 'Field partner for early-morning bird counts', 'Looking for someone to join bird counts around the campus lake at 6 am on Fridays.'],
  ['teammates', 'Information & Communication Engineering', 'Need a designer for an app project', 'Building a hall-meal booking app. Looking for someone who can design simple screens.'],
  ['general', 'Computer Science & Engineering', 'Library Wi-Fi is much faster this week', 'Just a heads-up: the central library Wi-Fi was upgraded. Good place to work now.'],
  ['general', 'Physics', 'Best quiet places to study on campus?', 'Share your favourite quiet study spots. Mine is the reading room on the second floor.'],
  ['general', 'Statistics', 'Thanks to everyone who filled in our survey', 'We received 312 responses. Results will be shared here after analysis.'],
  ['general', 'Microbiology', 'Rainy day — is the shuttle running?', 'Does anyone know if the campus shuttle is running on the usual schedule today?'],
  ['general', 'Botany', 'Krishnachura trees are in full bloom', 'The road near the Arts building looks beautiful this week.'],
  ['general', 'Pharmacy', 'Seminar on careers in pharma research', 'A short seminar on research careers will be held in the department next Wednesday.'],
  ['club', 'Computer Science & Engineering', 'Data Science Circle — new members welcome', 'We meet every Saturday to work on small data projects together. All departments are welcome.'],
  ['club', 'Environmental Science', 'Green Campus Volunteers monthly meeting', 'Planning next month’s tree-planting and waste-sorting drive. Join us on Thursday.'],
  ['club', 'Electrical & Electronic Engineering', 'Robotics club workshop on line followers', 'Beginner-friendly workshop this weekend. Components provided.'],
  ['event', 'Environmental Science', 'Volunteers needed for a tree-planting morning', 'We need 20 volunteers to plant saplings along the campus road. Gloves and tools provided.'],
  ['event', 'Biochemistry & Molecular Biology', 'Blood grouping camp in the department', 'Free blood grouping for students next week. Volunteers needed to help with registration.'],
  ['lost-found', 'Information & Communication Engineering', 'Found: blue water bottle near the library', 'Found a blue steel bottle at the central library entrance. Message me with a description.'],
  ['lost-found', 'Chemistry', 'Lost: calculator in the chemistry gallery', 'Lost a Casio fx-991 in Gallery 2 on Sunday. Please message me if you find it.'],
  ['lost-found', 'Mathematics', 'Found: a set of keys near the shaheed minar', 'Three keys on a red ring. Describe the keychain to collect them.'],
  ['lost-found', 'Zoology', 'Lost: black umbrella', 'Left a black umbrella in the zoology museum on Monday.'],
  ['study-group', 'Genetic Engineering & Biotechnology', 'Molecular biology journal club', 'Reading one short paper each week and discussing it for 30 minutes.', 'pending_review'],
  ['hackathon', 'Physics', 'Physics + coding hackathon team?', 'Anyone interested in a computational physics challenge next month?', 'pending_review'],
  ['general', 'Fisheries', 'Fish market prices this week', 'Prices at the Shaheb Bazar market seem much higher than last month.', 'pending_review'],
  ['skills-services', 'Pharmacy', 'Need help with my CV', 'Can someone review my CV for an internship application?', 'pending_review']
];
const COMMENTS = {
  'study-group': ['Count me in!', 'Which room exactly?', 'Can first-years join too?', 'I will bring past questions.', 'Great idea, see you there.'],
  hackathon: ['I can do the UI design.', 'Interested — sent you a message.', 'Is the team still looking?', 'What is the registration deadline?', 'Good luck to the team!'],
  competition: ['I would like to join the practice sessions.', 'When is the next meeting?', 'Do we need prior experience?', 'Interested!'],
  'skills-services': ['That is a great swap idea.', 'I can help with this.', 'Is this still available?', 'Thank you for offering this!'],
  'research-project': ['Very useful, thanks for sharing.', 'Please send me the link.', 'I worked on something similar last year.', 'Happy to collaborate on this.'],
  teammates: ['Interested, messaging you now.', 'What time commitment do you need?', 'I have done this before, happy to help.'],
  general: ['Agreed!', 'Thanks for the update.', 'Good to know.', 'Same experience here.'],
  club: ['See you on Saturday!', 'Do I need to register first?', 'Joined, thanks!'],
  event: ['I can volunteer.', 'What time should we arrive?', 'Count me in.'],
  'lost-found': ['Hope you find it soon.', 'I think I saw it at the front desk.', 'Shared with my friends.']
};
const CLUBS = [
  ['Computer Science & Engineering', 'Data Science Circle', 'research', 'Weekly sessions on data analysis, reproducible research and practice problems for all departments.'],
  ['Environmental Science', 'Green Campus Volunteers', 'volunteering', 'Tree planting, waste sorting and awareness campaigns on campus.'],
  ['Electrical & Electronic Engineering', 'Robotics & Embedded Systems Club', 'technology', 'Hands-on robot building, Arduino workshops and competition practice.'],
  ['Physics', 'Astronomy Club', 'academic', 'Night-sky observation sessions and talks on astrophysics.'],
  ['Mathematics', 'Problem Solving Society', 'academic', 'Olympiad-style problem sessions and puzzle nights.'],
  ['Zoology', 'Nature & Wildlife Watch', 'research', 'Bird counts, butterfly walks and biodiversity records around campus.']
];
const EVENTS = [
  [0, 'Intro to reproducible research', 'event', 70, 'CSE Seminar Room', 40, 'A hands-on introduction to version control and notebooks for research projects.'],
  [1, 'Tree-planting morning', 'volunteer', 130, 'Main gate', 25, 'Plant saplings along the campus road. Gloves and tools provided.'],
  [2, 'Line-follower robot workshop', 'event', 200, 'EEE Lab 3', 30, 'Build a simple line-following robot in teams of three.'],
  [3, 'Night-sky observation', 'event', 260, 'Central field', null, 'Telescope session to observe Jupiter and its moons. Weather permitting.'],
  [4, 'Puzzle night', 'event', 330, 'Mathematics common room', 50, 'Logic puzzles and short problem-solving challenges with prizes.'],
  [5, 'Campus butterfly walk', 'volunteer', 400, 'Botanical garden gate', 20, 'Help count butterflies along a fixed route for our campus survey.'],
  [1, 'Waste-sorting awareness day', 'volunteer', 520, 'TSC area', 30, 'Volunteers explain waste sorting at stalls around the TSC.'],
  [0, 'Data visualisation clinic', 'event', 610, 'Central library seminar room', 35, 'Bring your thesis charts and get feedback on making them clearer.'],
  [2, 'Robotics demo day', 'event', -200, 'EEE Lab 3', 60, 'Teams demonstrated their semester robots.'],
  [1, 'Blood donation camp support', 'volunteer', -330, 'Medical centre', 25, 'Volunteers helped register donors and guide visitors.']
];

/* ---------- helpers ---------- */
const config = loadConfig();
if (config.isProduction) {
  console.error('Demo data is for local development only and cannot be added when NODE_ENV=production.');
  process.exit(1);
}
const db = openDatabase(config.dbPath, { log: () => {} });
const id = () => crypto.randomUUID();
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const has = (key) => Boolean(db.prepare('SELECT 1 FROM demo_records WHERE demo_key=?').get(key));
const remember = (key, table, recordId) => db.prepare('INSERT INTO demo_records(demo_key,table_name,record_id,created_at) VALUES(?,?,?,?)').run(key, table, recordId, new Date().toISOString());
const lookup = (key) => db.prepare('SELECT record_id FROM demo_records WHERE demo_key=?').get(key)?.record_id;

function removeDemo() {
  const users = db.prepare("SELECT id FROM users WHERE is_demo=1").all().map((r) => r.id);
  if (!users.length) { db.exec('DELETE FROM demo_records'); console.log('No demo accounts found.'); return; }
  const list = users.map(() => '?').join(',');
  transaction(db, () => {
    const posts = db.prepare(`SELECT id FROM posts WHERE author_id IN (${list})`).all(...users).map((r) => r.id);
    const postList = posts.length ? posts.map(() => '?').join(',') : "''";
    const commentFilter = `SELECT id FROM post_comments WHERE author_id IN (${list}) OR post_id IN (${postList})`;
    db.prepare(`DELETE FROM user_warnings WHERE user_id IN (${list}) OR report_id IN (SELECT id FROM reports WHERE reporter_id IN (${list}) OR post_id IN (${postList}) OR comment_id IN (${commentFilter}))`).run(...users, ...users, ...posts, ...users, ...posts);
    db.prepare(`DELETE FROM reports WHERE reporter_id IN (${list}) OR post_id IN (${postList}) OR comment_id IN (${commentFilter})`).run(...users, ...posts, ...users, ...posts);
    db.prepare(`DELETE FROM post_comments WHERE author_id IN (${list}) OR post_id IN (${postList})`).run(...users, ...posts);
    db.prepare(`DELETE FROM posts WHERE id IN (${postList})`).run(...posts);
    db.prepare(`DELETE FROM campus_events WHERE created_by IN (${list})`).run(...users);
    db.prepare(`DELETE FROM clubs WHERE owner_id IN (${list})`).run(...users);
    db.prepare(`DELETE FROM teams WHERE owner_id IN (${list})`).run(...users);
    db.prepare(`DELETE FROM users WHERE id IN (${list})`).run(...users); // cascades profiles, memberships, messages, notifications
    db.exec('DELETE FROM demo_records');
  });
  console.log(`Removed ${users.length} demo accounts and their content. Real accounts were not touched.`);
}

function addDemo() {
  const students = buildStudents();
  const at = new Date().toISOString();
  let created = 0;
  let skipped = 0;
  let content = 0;
  transaction(db, () => {
    /* accounts */
    for (const s of students) {
      const existing = db.prepare('SELECT id, is_demo FROM users WHERE email=? COLLATE NOCASE OR roll_number=?').get(s.email, s.roll);
      if (existing) {
        if (!existing.is_demo) console.warn(`Skipped ${s.email}: a real account already uses this email or roll number.`);
        s.id = existing.is_demo ? existing.id : null;
        skipped += 1;
        continue;
      }
      s.id = id();
      const joined = hoursAgo(200 + Math.floor(rand() * 1500));
      db.prepare(`INSERT INTO users(id,full_name,email,password_hash,role,status,department,session_name,roll_number,verification_note,created_at,updated_at,is_demo,demo_username)
        VALUES(?,?,?,?,'student','approved',?,?,?,'Demo account created by the development seed script (not a verified student).',?,?,1,?)`)
        .run(s.id, s.fullName, s.email, bcrypt.hashSync(`1234#${s.username}`, 10), s.department, s.session, s.roll, joined, joined, s.username);
      db.prepare(`INSERT INTO student_profiles(user_id,bio,skills_json,interests_json,preferred_roles_json,availability,updated_at) VALUES(?,?,?,?,?,?,?)`)
        .run(s.id, s.bio, JSON.stringify(s.skills), JSON.stringify(s.interests), JSON.stringify(s.roles), s.availability, joined);
      created += 1;
    }
    const active = students.filter((s) => s.id);
    const byDept = (dept, offset = 0) => { const list = active.filter((s) => s.department === dept); return list.length ? list[offset % list.length] : active[offset % active.length]; };
    const other = (exclude, n) => pickSome(active.filter((s) => !exclude.includes(s.id)), n);

    /* research projects with members and join requests */
    PROJECTS.forEach(([dept, title, area, description, interests, skills, stage], i) => {
      const key = `project:${i}`;
      if (has(key)) return;
      const owner = byDept(dept, i);
      const pid = id();
      const when = hoursAgo(48 + i * 30);
      db.prepare(`INSERT INTO teams(id,owner_id,title,description,project_area,required_skills_json,capacity,status,created_at,updated_at,requirements,interests_json,stage,review_status)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'approved')`).run(pid, owner.id, title, description, area, JSON.stringify(skills), 4 + (i % 3), stage === 'completed' ? 'closed' : 'open', when, when,
        i % 2 ? 'About 4–6 hours per week.' : '', JSON.stringify(interests), stage);
      db.prepare("INSERT INTO team_members(team_id,user_id,role,status,project_role,invited_by,created_at,updated_at) VALUES(?,?,'owner','accepted','Project lead',?,?,?)").run(pid, owner.id, owner.id, when, when);
      other([owner.id], 1 + (i % 3)).forEach((m, j) => db.prepare("INSERT INTO team_members(team_id,user_id,role,status,project_role,invited_by,created_at,updated_at) VALUES(?,?,'member','accepted',?,?,?,?)")
        .run(pid, m.id, pick(ROLES), owner.id, when, when));
      if (i % 4 === 0) {
        const r = other([owner.id], 6)[5];
        db.prepare("INSERT OR IGNORE INTO team_members(team_id,user_id,role,status,project_role,message,created_at,updated_at) VALUES(?,?,'member','requested',?,?,?,?)")
          .run(pid, r.id, pick(ROLES), 'I would like to help — I have related coursework experience.', when, when);
      }
      remember(key, 'teams', pid);
      content += 1;
    });

    /* posts */
    POSTS.forEach(([type, dept, title, body, status = 'approved'], i) => {
      const key = `post:${i}`;
      if (has(key)) return;
      const author = byDept(dept, i + 1);
      const pid = id();
      // Spread posts over the last ~3 weeks in a mixed order, so the feed shows a variety of categories.
      const when = hoursAgo(1 + ((i * 37) % 47) * 10 + Math.floor(rand() * 8));
      const label = { general: 'General Campus Community', club: 'Student Clubs', teammates: 'Looking for Teammates', 'lost-found': 'Lost & Found', event: 'Events & Volunteers', 'research-project': 'Research & Study', 'study-group': 'Study', hackathon: 'Hackathon', competition: 'Competition', 'skills-services': 'Skill Swap' }[type];
      const published = status === 'approved';
      db.prepare(`INSERT INTO posts(id,author_id,author_name,author_role,type,category,title,body,status,published_title,published_body,created_at,updated_at,published_at)
        VALUES(?,?,?,'student',?,?,?,?,?,?,?,?,?,?)`).run(pid, author.id, author.fullName, type, label, title, body, status, published ? title : null, published ? body : null, when, when, published ? when : null);
      remember(key, 'posts', pid);
      content += 1;
      if (published) {
        const pool = COMMENTS[type] || COMMENTS.general;
        other([author.id], i % 4).forEach((c, j) => {
          const cid = id();
          db.prepare("INSERT INTO post_comments(id,post_id,author_id,body,status,created_at,updated_at) VALUES(?,?,?,?,'visible',?,?)")
            .run(cid, pid, c.id, pool[(i + j) % pool.length], new Date(Math.min(Date.now(), new Date(when).getTime() + (j + 1) * 3600e3 * 0.7)).toISOString(), at);
        });
      }
    });

    /* clubs, members, events */
    const clubIds = [];
    CLUBS.forEach(([dept, name, category, description], i) => {
      const key = `club:${i}`;
      if (has(key)) { clubIds[i] = { id: lookup(key) }; return; }
      const owner = byDept(dept, i + 2);
      const cid = id();
      const when = hoursAgo(900 + i * 50);
      db.prepare("INSERT INTO clubs(id,owner_id,name,description,category,status,created_at,updated_at) VALUES(?,?,?,?,?,'approved',?,?)").run(cid, owner.id, name, description, category, when, when);
      db.prepare("INSERT INTO club_members(club_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'founder','active',?,?)").run(cid, owner.id, when, when);
      other([owner.id], 6 + i * 2).forEach((m, j) => db.prepare("INSERT INTO club_members(club_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'member',?,?,?)")
        .run(cid, m.id, j < 2 ? 'pending' : 'active', when, when));
      clubIds[i] = { id: cid, owner: owner.id };
      remember(key, 'clubs', cid);
      content += 1;
    });
    EVENTS.forEach(([clubIndex, title, kind, inHours, venue, capacity, description], i) => {
      const key = `event:${i}`;
      if (has(key)) return;
      const club = clubIds[clubIndex];
      const organiser = club?.owner || db.prepare('SELECT owner_id FROM clubs WHERE id=?').get(club?.id)?.owner_id;
      if (!organiser) return;
      const eid = id();
      const startsAt = new Date(Date.now() + inHours * 3600e3).toISOString();
      db.prepare(`INSERT INTO campus_events(id,created_by,club_id,title,description,kind,starts_at,venue,capacity,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,'approved',?,?)`).run(eid, organiser, club.id, title, description, kind, startsAt, venue, capacity, hoursAgo(300), hoursAgo(300));
      const past = inHours < 0;
      other([organiser], Math.min(capacity || 40, 6 + i * 2)).forEach((m) => db.prepare("INSERT INTO event_registrations(event_id,user_id,status,created_at,updated_at) VALUES(?,?,?,?,?)")
        .run(eid, m.id, past ? 'attended' : 'registered', hoursAgo(100), hoursAgo(100)));
      remember(key, 'campus_events', eid);
      content += 1;
    });

    /* a few accepted collaborations with short conversations */
    const chats = [['Hi! Saw your project post — I would love to help with the data analysis.', 'Great, thanks! Shall we meet at the library on Sunday?', 'Sunday 3 pm works for me.'],
      ['Are you still looking for a hackathon teammate?', 'Yes! What are you good at?', 'Mostly UI design and presentations.'],
      ['Could you share the paper you mentioned in the study group?', 'Sure, sending it now.']];
    for (let i = 0; i < 12; i += 1) {
      const key = `collab:${i}`;
      if (has(key) || active.length < 30) continue;
      const a = active[(i * 7) % active.length];
      const b = active[(i * 7 + 11) % active.length];
      if (a.id === b.id || db.prepare('SELECT 1 FROM collaboration_requests WHERE requester_id=? AND recipient_id=?').get(a.id, b.id)) continue;
      const rid = id();
      const status = i % 4 === 3 ? 'pending' : 'accepted';
      db.prepare('INSERT INTO collaboration_requests(id,requester_id,recipient_id,message,status,created_at,responded_at) VALUES(?,?,?,?,?,?,?)')
        .run(rid, a.id, b.id, 'Hi! I think our interests overlap — would you like to work together?', status, hoursAgo(120 - i), status === 'accepted' ? hoursAgo(118 - i) : null);
      if (status === 'accepted') {
        chats[i % chats.length].forEach((text, j) => db.prepare('INSERT INTO messages(id,sender_id,recipient_id,body,created_at,read_at) VALUES(?,?,?,?,?,?)')
          .run(id(), j % 2 ? b.id : a.id, j % 2 ? a.id : b.id, text, hoursAgo(100 - i - j * 0.5), hoursAgo(99 - i)));
      }
      remember(key, 'collaboration_requests', rid);
      content += 1;
    }
  });
  const total = db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo=1').get().n;
  console.log(`\nDemo data ready: ${total} demo accounts (${created} new, ${skipped} already present), ${content} new content items.`);
  console.log(`Sign in with any demo email, e.g. ${students[0].email}  /  password 1234#${students[0].username}`);
  console.log('All demo usernames: npm run demo-data -- --list     Remove everything: npm run demo-data -- --remove\n');
}

function listDemo() {
  const rows = db.prepare("SELECT demo_username, email, full_name, department, status FROM users WHERE is_demo=1 ORDER BY demo_username").all();
  if (!rows.length) { console.log('No demo accounts yet. Run: npm run demo-data'); return; }
  console.log('username            email                        password              department');
  for (const r of rows) console.log(`${r.demo_username.padEnd(20)}${r.email.padEnd(29)}${`1234#${r.demo_username}`.padEnd(22)}${r.department}${r.status !== 'approved' ? ` (${r.status})` : ''}`);
  console.log(`\n${rows.length} demo accounts. Passwords follow the pattern 1234#username unless changed.`);
}

if (process.argv.includes('--remove')) removeDemo();
else if (process.argv.includes('--list')) listDemo();
else addDemo();
db.close();
