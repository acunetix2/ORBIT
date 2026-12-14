// ORBIT Terms of Use and Privacy Notice, shown in Setup. The user must scroll to the end and
// click "I agree" to install; "Decline" closes Setup without installing anything.

export const TERMS_VERSION = "2026-12-12";

export const TERMS_HTML = `
<h3>ORBIT Terms of Use</h3>
<p class="meta">Version ${TERMS_VERSION}. Please read these terms carefully. By clicking <b>I agree</b> you accept them. If you do not agree, click <b>Decline</b> and ORBIT will not be installed.</p>

<h4>1. Who these terms are between</h4>
<p>These terms are an agreement between you (the person installing or using ORBIT, or the organisation on whose behalf you install it) and the author of ORBIT, acunetix2 ("the author", "we"). "ORBIT" means the ORBIT desktop application, its Setup program, its updates and its documentation.</p>

<h4>2. Licence to use ORBIT</h4>
<p>We grant you a personal, non-exclusive, non-transferable, revocable licence to install and use ORBIT on computers that you own or are authorised to administer, for monitoring and maintaining those computers. You may make copies of the Setup program for your own backup.</p>
<p>You may not: (a) sell, rent, lease or sublicense ORBIT; (b) remove or alter any copyright notice, credit or attribution in ORBIT; (c) reverse engineer ORBIT except to the extent applicable law expressly permits it; or (d) use ORBIT in breach of any law or of these terms.</p>

<h4>3. Acceptable use</h4>
<p>ORBIT shows information that Windows already makes available to your user account: running programs, network connections, USB devices, installed software, drivers, logs, battery, power, Wi-Fi and media. You agree to use ORBIT only on systems and networks you own or are authorised to inspect. In particular you agree that you will not use ORBIT to:</p>
<ul>
<li>monitor another person's computer, activity or communications without their knowledge and lawful consent;</li>
<li>connect to a Wi-Fi network, captive portal or paid hotspot you are not entitled to use, or attempt to obtain or guess a network password;</li>
<li>interfere with, disrupt or gain unauthorised access to any computer, network or service;</li>
<li>uninstall software, delete files or change settings on a computer you are not authorised to administer.</li>
</ul>
<p>Some features (for example ending a process, uninstalling a program, cleaning temporary files, emptying the Recycle Bin, changing power settings or connecting to a network) change your system. ORBIT always asks you to confirm these first and records them in Activity History. You are responsible for the actions you confirm.</p>

<h4>4. Estimates and information</h4>
<p>Many figures in ORBIT are estimates: for example battery use per app, energy and internet costs, electricity tariffs, exchange rates, the distance to a Wi-Fi access point, IP-address locations, health forecasts, vulnerability matches and the notes detected in music. They are provided for information only and may be inaccurate or out of date. Do not rely on them for billing, safety, legal, financial or security decisions without checking them against an authoritative source (your bill, your provider, the software vendor).</p>
<p>A vulnerability match means that a program's name and version resemble an entry in a public database. It is not proof that your computer is vulnerable or compromised.</p>

<h4>5. Optional online features</h4>
<p>ORBIT works offline. A few optional features contact a third-party service only when you turn them on or click them: lyrics (lrclib.net), exchange rates (open.er-api.com), vulnerability matching (public vulnerability databases), updates (the update location you choose), and any local AI model you configure. Those services are provided by third parties under their own terms. We are not responsible for their availability, content or accuracy.</p>
<p>Opening a captive portal or a hotspot's payment page shows that provider's own web page. Any payment you make is between you and that provider. ORBIT does not process, see or store payment details.</p>

<h4>6. Updates</h4>
<p>ORBIT can check for updates and tell you when one is available. Updates are installed only when you choose to install them. These terms apply to updates unless an update comes with different terms.</p>

<h4>7. Ownership</h4>
<p>ORBIT is licensed, not sold. The author keeps all rights, title and interest in ORBIT, including copyright. Third-party components included in ORBIT (such as Electron, React, three.js, fonts, DB-IP country data and Natural Earth map data) are provided under their own licences, which remain in force; credits are shown in the app.</p>

<h4>8. No warranty</h4>
<p>To the fullest extent permitted by law, ORBIT is provided "as is" and "as available", without warranty of any kind, express or implied, including warranties of merchantability, fitness for a particular purpose, accuracy and non-infringement. We do not warrant that ORBIT will be error-free, uninterrupted, secure, or that it will detect every problem, threat or vulnerability.</p>

<h4>9. Limitation of liability</h4>
<p>To the fullest extent permitted by law, the author will not be liable for any indirect, incidental, special, consequential or punitive damages, or for any loss of data, profits, revenue, or business, arising from your use of or inability to use ORBIT, even if advised of the possibility of such damages. Where liability cannot be excluded, it is limited to the amount you paid for ORBIT, if any. Nothing in these terms limits liability that cannot be limited by law, or your statutory rights as a consumer.</p>

<h4>10. Backups and your responsibility</h4>
<p>Before using features that remove programs or files, you should keep backups of important data. Files removed by cleaning temporary folders or emptying the Recycle Bin usually cannot be recovered.</p>

<h4>11. Ending these terms</h4>
<p>You may stop using ORBIT at any time and uninstall it from Windows Settings › Apps or from ORBIT's own uninstaller. These terms end automatically if you breach them. When they end you must stop using ORBIT. Sections 4, 7, 8, 9 and 13 continue after they end.</p>

<h4>12. Changes to these terms</h4>
<p>We may update these terms in a future version of ORBIT. If we do, the new version will be shown before it applies to you, and you can choose not to install that version.</p>

<h4>13. Governing law</h4>
<p>These terms are governed by the laws of the Republic of Kenya, without regard to conflict-of-law rules. Courts in Kenya have jurisdiction over any dispute, except where the law of your country of residence gives you the right to bring proceedings where you live.</p>

<h3>ORBIT Privacy Notice</h3>
<p class="meta">This notice explains what ORBIT reads, what it keeps and what it sends. It complements the Kenya Data Protection Act, 2019 and similar laws where you live.</p>

<h4>1. Summary</h4>
<p>ORBIT runs on your computer and keeps its data on your computer. There is no account, no advertising, no analytics and no telemetry. The author does not receive any of your data.</p>

<h4>2. What ORBIT reads</h4>
<p>To show its pages, ORBIT reads information that Windows provides to your user account, including: running processes and their resource use; network connections and per-app data usage; USB and other devices; installed programs and drivers; Windows logs; battery, power and temperature readings; Wi-Fi networks in range and their signal strength; what media apps report as playing; and, if you start them, audio levels from system audio or your microphone.</p>
<p>ORBIT does not read the contents of your files, messages, web pages or network traffic. It does not log keystrokes, take screenshots of your screen or record audio. Audio is analysed in memory to draw the visualizer and is never saved.</p>

<h4>3. What ORBIT stores</h4>
<p>ORBIT stores history in a local database in your Windows user profile (for example network connection history, screen time per app, USB device history, battery and power history, daily energy and data totals, and Activity History). You can see how much is stored, change how long it is kept, export it and delete it in Settings › Privacy. Uninstalling ORBIT offers to remove this data.</p>
<p>Wi-Fi passwords you type to connect are handed to Windows, which saves them in its own network profile as it does for any connection. ORBIT does not keep its own copy.</p>

<h4>4. What ORBIT sends, and when</h4>
<p>Nothing is sent unless you turn on or click an online feature:</p>
<ul>
<li><b>Lyrics</b> (off by default): the song's title, artist, album and length are sent to lrclib.net.</li>
<li><b>Exchange rates</b> (on click): the two currency codes are sent to open.er-api.com.</li>
<li><b>Vulnerability matching</b> (off by default): program names and versions are compared with public vulnerability databases.</li>
<li><b>Updates</b>: ORBIT reads the update location you choose.</li>
<li><b>Phone companion</b> (off by default): serves a page to devices you pair on your local network.</li>
<li><b>AI assistant</b>: uses only a model running on your own computer (Ollama or LM Studio) if you set one up.</li>
</ul>
<p>Each service receives your IP address as part of any internet request. Their own privacy policies apply.</p>

<h4>5. Your choices and rights</h4>
<p>You can turn each optional feature off, clear history at any time, export your data, and uninstall ORBIT. Because the author does not hold your data, requests to access or delete it are fulfilled by those controls on your own computer.</p>

<h4>6. Children</h4>
<p>ORBIT is a system tool and is not directed at children under 13.</p>

<h4>7. Security</h4>
<p>ORBIT runs with standard user rights unless you choose to run it as administrator, confirms changes before making them, and keeps its data inside your user profile. No method of storage is perfectly secure; protect your Windows account with a password.</p>

<h4>8. Changes to this notice</h4>
<p>If a future version changes what ORBIT collects or sends, this notice will be updated and shown when you install that version.</p>

<p class="end">End of the Terms of Use and Privacy Notice.</p>
`;
