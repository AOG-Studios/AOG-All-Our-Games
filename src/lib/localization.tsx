import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export const supportedLanguages = [
  { value: "ar", label: "العربية" },
  { value: "bg", label: "Български" },
  { value: "cs", label: "Čeština" },
  { value: "da", label: "Dansk" },
  { value: "de", label: "Deutsch" },
  { value: "en", label: "English" },
  { value: "es-ES", label: "Español - España" },
  { value: "es-419", label: "Español - Latinoamérica" },
  { value: "fi", label: "Suomi" },
  { value: "fil", label: "Filipino" },
  { value: "fr", label: "Français" },
  { value: "hi", label: "हिन्दी" },
  { value: "hu", label: "Magyar" },
  { value: "id", label: "Bahasa Indonesia" },
  { value: "it", label: "Italiano" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "ms", label: "Bahasa Melayu" },
  { value: "nl", label: "Nederlands" },
  { value: "nb", label: "Norsk bokmål" },
  { value: "pl", label: "Polski" },
  { value: "pt-PT", label: "Português - Portugal" },
  { value: "pt-BR", label: "Português - Brasil" },
  { value: "ro", label: "Română" },
  { value: "ru", label: "Русский" },
  { value: "sv", label: "Svenska" },
  { value: "th", label: "ไทย" },
  { value: "tr", label: "Türkçe" },
  { value: "uk", label: "Українська" },
  { value: "vi", label: "Tiếng Việt" },
  { value: "zh-CN", label: "简体中文" },
  { value: "zh-TW", label: "繁體中文" },
] as const;

export type LanguageCode = typeof supportedLanguages[number]["value"];
export type TranslationKey =
  | "store"
  | "library"
  | "games"
  | "bookmarks"
  | "recentlyPlayed"
  | "settings"
  | "general"
  | "integrations"
  | "features"
  | "interface"
  | "language"
  | "notifications"
  | "downloads"
  | "search"
  | "play"
  | "install"
  | "scanForGames"
  | "whatsNew"
  | "shareFeedback"
  | "playTimeUnavailable"
  | "installed"
  | "searchSettings"
  | "noMatchingSections"
  | "connected"
  | "notConnected"
  | "connect"
  | "disconnect"
  | "disconnecting"
  | "closeSettings"
  | "noGamesMatchSearch"
  | "noBookmarksMatchFilters"
  | "noBookmarksYet"
  | "libraryWaiting"
  | "tryAnotherTitlePlatform";

const english: Record<TranslationKey, string> = {
  store: "Store",
  library: "Library",
  games: "Games",
  bookmarks: "Bookmarks",
  recentlyPlayed: "Recently played",
  settings: "Settings",
  general: "General",
  integrations: "Integrations",
  features: "Features",
  interface: "Interface",
  language: "Language",
  notifications: "Notifications",
  downloads: "Downloads",
  search: "Search",
  play: "Play",
  install: "Install",
  scanForGames: "Scan for games",
  whatsNew: "What's new",
  shareFeedback: "Share feedback",
  playTimeUnavailable: "Play time unavailable",
  installed: "Installed",
  searchSettings: "Search settings",
  noMatchingSections: "No matching sections",
  connected: "Connected",
  notConnected: "Not connected",
  connect: "Connect",
  disconnect: "Disconnect",
  disconnecting: "Disconnecting…",
  closeSettings: "Close settings",
  noGamesMatchSearch: "No games match your search",
  noBookmarksMatchFilters: "No bookmarks match your filters",
  noBookmarksYet: "No bookmarks yet",
  libraryWaiting: "Your library is waiting",
  tryAnotherTitlePlatform: "Try another title or platform.",
};

type TranslationRow = readonly string[];
const translationKeys = Object.keys(english) as TranslationKey[];
const translations: Record<LanguageCode, TranslationRow> = {
  ar: ["المتجر", "المكتبة", "الألعاب", "الإشارات المرجعية", "تم لعبها مؤخرًا", "الإعدادات", "عام", "التكاملات", "الميزات", "الواجهة", "اللغة", "الإشعارات", "التنزيلات", "بحث", "تشغيل", "تثبيت", "البحث عن ألعاب", "ما الجديد", "مشاركة الملاحظات", "وقت اللعب غير متاح", "مثبّت"],
  bg: ["Магазин", "Библиотека", "Игри", "Отметки", "Играни наскоро", "Настройки", "Общи", "Интеграции", "Функции", "Интерфейс", "Език", "Известия", "Изтегляния", "Търсене", "Играй", "Инсталирай", "Сканирай за игри", "Какво ново", "Сподели отзив", "Времето за игра не е налично", "Инсталирани"],
  cs: ["Obchod", "Knihovna", "Hry", "Záložky", "Nedávno hrané", "Nastavení", "Obecné", "Integrace", "Funkce", "Rozhraní", "Jazyk", "Oznámení", "Stahování", "Hledat", "Hrát", "Instalovat", "Vyhledat hry", "Co je nového", "Sdílet zpětnou vazbu", "Doba hraní není k dispozici", "Nainstalované"],
  da: ["Butik", "Bibliotek", "Spil", "Bogmærker", "Spillet for nylig", "Indstillinger", "Generelt", "Integrationer", "Funktioner", "Grænseflade", "Sprog", "Meddelelser", "Downloads", "Søg", "Spil", "Installer", "Søg efter spil", "Nyheder", "Del feedback", "Spilletid er ikke tilgængelig", "Installeret"],
  de: ["Store", "Bibliothek", "Spiele", "Lesezeichen", "Kürzlich gespielt", "Einstellungen", "Allgemein", "Integrationen", "Funktionen", "Oberfläche", "Sprache", "Benachrichtigungen", "Downloads", "Suche", "Spielen", "Installieren", "Nach Spielen suchen", "Neuigkeiten", "Feedback teilen", "Spielzeit nicht verfügbar", "Installiert"],
  en: ["Store", "Library", "Games", "Bookmarks", "Recently played", "Settings", "General", "Integrations", "Features", "Interface", "Language", "Notifications", "Downloads", "Search", "Play", "Install", "Scan for games", "What's new", "Share feedback", "Play time unavailable", "Installed"],
  "es-ES": ["Tienda", "Biblioteca", "Juegos", "Marcadores", "Jugados recientemente", "Ajustes", "General", "Integraciones", "Funciones", "Interfaz", "Idioma", "Notificaciones", "Descargas", "Buscar", "Jugar", "Instalar", "Buscar juegos", "Novedades", "Compartir comentarios", "Tiempo de juego no disponible", "Instalados"],
  "es-419": ["Tienda", "Biblioteca", "Juegos", "Favoritos", "Jugados recientemente", "Configuración", "General", "Integraciones", "Funciones", "Interfaz", "Idioma", "Notificaciones", "Descargas", "Buscar", "Jugar", "Instalar", "Buscar juegos", "Novedades", "Enviar comentarios", "Tiempo de juego no disponible", "Instalados"],
  fi: ["Kauppa", "Kirjasto", "Pelit", "Kirjanmerkit", "Äskettäin pelatut", "Asetukset", "Yleiset", "Integraatiot", "Ominaisuudet", "Käyttöliittymä", "Kieli", "Ilmoitukset", "Lataukset", "Haku", "Pelaa", "Asenna", "Etsi pelejä", "Mitä uutta", "Jaa palautetta", "Peliajat eivät ole saatavilla", "Asennetut"],
  fil: ["Tindahan", "Library", "Mga laro", "Mga bookmark", "Kamakailang nilaro", "Mga setting", "Pangkalahatan", "Mga integration", "Mga feature", "Interface", "Wika", "Mga notification", "Mga download", "Maghanap", "Laruin", "I-install", "Mag-scan ng mga laro", "Ano'ng bago", "Magbahagi ng feedback", "Hindi available ang oras ng paglalaro", "Naka-install"],
  fr: ["Boutique", "Bibliothèque", "Jeux", "Favoris", "Récemment joués", "Paramètres", "Général", "Intégrations", "Fonctionnalités", "Interface", "Langue", "Notifications", "Téléchargements", "Rechercher", "Jouer", "Installer", "Rechercher des jeux", "Nouveautés", "Partager un avis", "Temps de jeu indisponible", "Installés"],
  hi: ["स्टोर", "लाइब्रेरी", "गेम", "बुकमार्क", "हाल ही में खेले गए", "सेटिंग", "सामान्य", "एकीकरण", "सुविधाएँ", "इंटरफ़ेस", "भाषा", "सूचनाएँ", "डाउनलोड", "खोजें", "खेलें", "इंस्टॉल करें", "गेम खोजें", "नया क्या है", "फ़ीडबैक साझा करें", "खेलने का समय उपलब्ध नहीं है", "इंस्टॉल किए गए"],
  hu: ["Áruház", "Könyvtár", "Játékok", "Könyvjelzők", "Nemrég játszott", "Beállítások", "Általános", "Integrációk", "Funkciók", "Felület", "Nyelv", "Értesítések", "Letöltések", "Keresés", "Játék", "Telepítés", "Játékok keresése", "Újdonságok", "Visszajelzés küldése", "A játékidő nem érhető el", "Telepítve"],
  id: ["Toko", "Pustaka", "Game", "Bookmark", "Baru dimainkan", "Pengaturan", "Umum", "Integrasi", "Fitur", "Antarmuka", "Bahasa", "Notifikasi", "Unduhan", "Cari", "Mainkan", "Instal", "Pindai game", "Yang baru", "Bagikan masukan", "Waktu bermain tidak tersedia", "Terpasang"],
  it: ["Negozio", "Libreria", "Giochi", "Segnalibri", "Giocati di recente", "Impostazioni", "Generali", "Integrazioni", "Funzionalità", "Interfaccia", "Lingua", "Notifiche", "Download", "Cerca", "Gioca", "Installa", "Cerca giochi", "Novità", "Invia feedback", "Tempo di gioco non disponibile", "Installati"],
  ja: ["ストア", "ライブラリ", "ゲーム", "ブックマーク", "最近プレイしたゲーム", "設定", "一般", "連携", "機能", "インターフェース", "言語", "通知", "ダウンロード", "検索", "プレイ", "インストール", "ゲームをスキャン", "新着情報", "フィードバックを送信", "プレイ時間は利用できません", "インストール済み"],
  ko: ["스토어", "라이브러리", "게임", "북마크", "최근 플레이", "설정", "일반", "연동", "기능", "인터페이스", "언어", "알림", "다운로드", "검색", "플레이", "설치", "게임 검색", "새로운 소식", "피드백 보내기", "플레이 시간을 사용할 수 없음", "설치됨"],
  ms: ["Kedai", "Pustaka", "Permainan", "Penanda halaman", "Baru dimainkan", "Tetapan", "Umum", "Integrasi", "Ciri", "Antara muka", "Bahasa", "Pemberitahuan", "Muat turun", "Cari", "Main", "Pasang", "Imbas permainan", "Apa yang baharu", "Kongsi maklum balas", "Masa permainan tidak tersedia", "Dipasang"],
  nl: ["Winkel", "Bibliotheek", "Games", "Bladwijzers", "Recent gespeeld", "Instellingen", "Algemeen", "Integraties", "Functies", "Interface", "Taal", "Meldingen", "Downloads", "Zoeken", "Spelen", "Installeren", "Games scannen", "Wat is nieuw", "Feedback delen", "Speeltijd niet beschikbaar", "Geïnstalleerd"],
  nb: ["Butikk", "Bibliotek", "Spill", "Bokmerker", "Nylig spilt", "Innstillinger", "Generelt", "Integrasjoner", "Funksjoner", "Grensesnitt", "Språk", "Varsler", "Nedlastinger", "Søk", "Spill", "Installer", "Søk etter spill", "Hva er nytt", "Del tilbakemelding", "Spilletid er ikke tilgjengelig", "Installert"],
  pl: ["Sklep", "Biblioteka", "Gry", "Zakładki", "Ostatnio grane", "Ustawienia", "Ogólne", "Integracje", "Funkcje", "Interfejs", "Język", "Powiadomienia", "Pobrane", "Szukaj", "Graj", "Zainstaluj", "Skanuj w poszukiwaniu gier", "Co nowego", "Prześlij opinię", "Czas gry jest niedostępny", "Zainstalowane"],
  "pt-PT": ["Loja", "Biblioteca", "Jogos", "Marcadores", "Jogos recentes", "Definições", "Geral", "Integrações", "Funcionalidades", "Interface", "Idioma", "Notificações", "Transferências", "Pesquisar", "Jogar", "Instalar", "Procurar jogos", "Novidades", "Partilhar feedback", "Tempo de jogo indisponível", "Instalados"],
  "pt-BR": ["Loja", "Biblioteca", "Jogos", "Favoritos", "Jogados recentemente", "Configurações", "Geral", "Integrações", "Recursos", "Interface", "Idioma", "Notificações", "Downloads", "Buscar", "Jogar", "Instalar", "Buscar jogos", "Novidades", "Enviar feedback", "Tempo de jogo indisponível", "Instalados"],
  ro: ["Magazin", "Bibliotecă", "Jocuri", "Marcaje", "Jucate recent", "Setări", "Generale", "Integrări", "Funcții", "Interfață", "Limbă", "Notificări", "Descărcări", "Caută", "Joacă", "Instalează", "Scanează jocurile", "Noutăți", "Trimite feedback", "Timpul de joc nu este disponibil", "Instalate"],
  ru: ["Магазин", "Библиотека", "Игры", "Закладки", "Недавно запущенные", "Настройки", "Общие", "Интеграции", "Функции", "Интерфейс", "Язык", "Уведомления", "Загрузки", "Поиск", "Играть", "Установить", "Найти игры", "Что нового", "Оставить отзыв", "Время игры недоступно", "Установленные"],
  sv: ["Butik", "Bibliotek", "Spel", "Bokmärken", "Nyligen spelade", "Inställningar", "Allmänt", "Integrationer", "Funktioner", "Gränssnitt", "Språk", "Aviseringar", "Nedladdningar", "Sök", "Spela", "Installera", "Sök efter spel", "Nyheter", "Dela feedback", "Speltid är inte tillgänglig", "Installerade"],
  th: ["ร้านค้า", "คลังเกม", "เกม", "บุ๊กมาร์ก", "เล่นล่าสุด", "การตั้งค่า", "ทั่วไป", "การเชื่อมต่อ", "ฟีเจอร์", "อินเทอร์เฟซ", "ภาษา", "การแจ้งเตือน", "ดาวน์โหลด", "ค้นหา", "เล่น", "ติดตั้ง", "สแกนหาเกม", "มีอะไรใหม่", "ส่งความคิดเห็น", "ไม่มีข้อมูลเวลาเล่น", "ติดตั้งแล้ว"],
  tr: ["Mağaza", "Kütüphane", "Oyunlar", "Yer imleri", "Son oynananlar", "Ayarlar", "Genel", "Entegrasyonlar", "Özellikler", "Arayüz", "Dil", "Bildirimler", "İndirmeler", "Ara", "Oyna", "Yükle", "Oyunları tara", "Yenilikler", "Geri bildirim paylaş", "Oyun süresi kullanılamıyor", "Yüklü"],
  uk: ["Магазин", "Бібліотека", "Ігри", "Закладки", "Нещодавно зіграні", "Налаштування", "Загальні", "Інтеграції", "Функції", "Інтерфейс", "Мова", "Сповіщення", "Завантаження", "Пошук", "Грати", "Установити", "Знайти ігри", "Що нового", "Надіслати відгук", "Час гри недоступний", "Установлено"],
  vi: ["Cửa hàng", "Thư viện", "Trò chơi", "Dấu trang", "Chơi gần đây", "Cài đặt", "Chung", "Tích hợp", "Tính năng", "Giao diện", "Ngôn ngữ", "Thông báo", "Tải xuống", "Tìm kiếm", "Chơi", "Cài đặt", "Quét trò chơi", "Có gì mới", "Gửi phản hồi", "Không có thời gian chơi", "Đã cài đặt"],
  "zh-CN": ["商店", "游戏库", "游戏", "书签", "最近玩过", "设置", "常规", "集成", "功能", "界面", "语言", "通知", "下载", "搜索", "开始游戏", "安装", "扫描游戏", "最新动态", "分享反馈", "游戏时长不可用", "已安装"],
  "zh-TW": ["商店", "遊戲庫", "遊戲", "書籤", "最近遊玩", "設定", "一般", "整合", "功能", "介面", "語言", "通知", "下載", "搜尋", "遊玩", "安裝", "掃描遊戲", "最新消息", "分享意見", "遊玩時間無法使用", "已安裝"],
};

const additionalTranslations: Partial<Record<LanguageCode, Partial<Record<TranslationKey, string>>>> = {
  ar: { searchSettings: "البحث في الإعدادات", noMatchingSections: "لا توجد أقسام مطابقة", connected: "متصل", notConnected: "غير متصل", connect: "اتصال", disconnect: "قطع الاتصال", disconnecting: "جارٍ قطع الاتصال…", closeSettings: "إغلاق الإعدادات", noGamesMatchSearch: "لا توجد ألعاب تطابق بحثك", noBookmarksMatchFilters: "لا توجد إشارات مرجعية تطابق عوامل التصفية", noBookmarksYet: "لا توجد إشارات مرجعية بعد", libraryWaiting: "مكتبتك بانتظارك", tryAnotherTitlePlatform: "جرّب عنوانًا أو منصة أخرى." },
  bg: { searchSettings: "Търсене в настройките", noMatchingSections: "Няма съвпадащи раздели", connected: "Свързан", notConnected: "Не е свързан", connect: "Свързване", disconnect: "Прекъсване", disconnecting: "Прекъсване на връзката…", closeSettings: "Затвори настройките", noGamesMatchSearch: "Няма игри, отговарящи на търсенето", noBookmarksMatchFilters: "Няма отметки, отговарящи на филтрите", noBookmarksYet: "Все още няма отметки", libraryWaiting: "Библиотеката ви очаква", tryAnotherTitlePlatform: "Опитайте друго заглавие или платформа." },
  cs: { searchSettings: "Hledat v nastavení", noMatchingSections: "Žádné odpovídající sekce", connected: "Připojeno", notConnected: "Nepřipojeno", connect: "Připojit", disconnect: "Odpojit", disconnecting: "Odpojování…", closeSettings: "Zavřít nastavení", noGamesMatchSearch: "Vyhledávání neodpovídají žádné hry", noBookmarksMatchFilters: "Filtrům neodpovídají žádné záložky", noBookmarksYet: "Zatím žádné záložky", libraryWaiting: "Vaše knihovna čeká", tryAnotherTitlePlatform: "Zkuste jiný název nebo platformu." },
  da: { searchSettings: "Søg i indstillinger", noMatchingSections: "Ingen matchende afsnit", connected: "Tilsluttet", notConnected: "Ikke tilsluttet", connect: "Tilslut", disconnect: "Afbryd", disconnecting: "Afbryder…", closeSettings: "Luk indstillinger", noGamesMatchSearch: "Ingen spil matcher din søgning", noBookmarksMatchFilters: "Ingen bogmærker matcher dine filtre", noBookmarksYet: "Ingen bogmærker endnu", libraryWaiting: "Dit bibliotek venter", tryAnotherTitlePlatform: "Prøv en anden titel eller platform." },
  de: { searchSettings: "Einstellungen durchsuchen", noMatchingSections: "Keine passenden Bereiche", connected: "Verbunden", notConnected: "Nicht verbunden", connect: "Verbinden", disconnect: "Trennen", disconnecting: "Verbindung wird getrennt…", closeSettings: "Einstellungen schließen", noGamesMatchSearch: "Keine Spiele entsprechen deiner Suche", noBookmarksMatchFilters: "Keine Lesezeichen entsprechen deinen Filtern", noBookmarksYet: "Noch keine Lesezeichen", libraryWaiting: "Deine Bibliothek wartet auf dich", tryAnotherTitlePlatform: "Versuche einen anderen Titel oder eine andere Plattform." },
  en: { searchSettings: "Search settings", noMatchingSections: "No matching sections", connected: "Connected", notConnected: "Not connected", connect: "Connect", disconnect: "Disconnect", disconnecting: "Disconnecting…", closeSettings: "Close settings", noGamesMatchSearch: "No games match your search", noBookmarksMatchFilters: "No bookmarks match your filters", noBookmarksYet: "No bookmarks yet", libraryWaiting: "Your library is waiting", tryAnotherTitlePlatform: "Try another title or platform." },
  "es-ES": { searchSettings: "Buscar en ajustes", noMatchingSections: "No hay secciones coincidentes", connected: "Conectado", notConnected: "No conectado", connect: "Conectar", disconnect: "Desconectar", disconnecting: "Desconectando…", closeSettings: "Cerrar ajustes", noGamesMatchSearch: "Ningún juego coincide con tu búsqueda", noBookmarksMatchFilters: "Ningún marcador coincide con tus filtros", noBookmarksYet: "Aún no hay marcadores", libraryWaiting: "Tu biblioteca te espera", tryAnotherTitlePlatform: "Prueba con otro título o plataforma." },
  "es-419": { searchSettings: "Buscar en configuración", noMatchingSections: "No hay secciones coincidentes", connected: "Conectado", notConnected: "No conectado", connect: "Conectar", disconnect: "Desconectar", disconnecting: "Desconectando…", closeSettings: "Cerrar configuración", noGamesMatchSearch: "Ningún juego coincide con tu búsqueda", noBookmarksMatchFilters: "Ningún favorito coincide con tus filtros", noBookmarksYet: "Aún no hay favoritos", libraryWaiting: "Tu biblioteca te espera", tryAnotherTitlePlatform: "Prueba con otro título o plataforma." },
  fi: { searchSettings: "Hae asetuksista", noMatchingSections: "Ei vastaavia osioita", connected: "Yhdistetty", notConnected: "Ei yhdistetty", connect: "Yhdistä", disconnect: "Katkaise yhteys", disconnecting: "Katkaistaan yhteyttä…", closeSettings: "Sulje asetukset", noGamesMatchSearch: "Yksikään peli ei vastaa hakuasi", noBookmarksMatchFilters: "Yksikään kirjanmerkki ei vastaa suodattimia", noBookmarksYet: "Ei vielä kirjanmerkkejä", libraryWaiting: "Kirjastosi odottaa", tryAnotherTitlePlatform: "Kokeile toista nimeä tai alustaa." },
  fil: { searchSettings: "Maghanap sa settings", noMatchingSections: "Walang tumutugmang seksyon", connected: "Nakakonekta", notConnected: "Hindi nakakonekta", connect: "Kumonekta", disconnect: "Idiskonekta", disconnecting: "Dinidiskonekta…", closeSettings: "Isara ang settings", noGamesMatchSearch: "Walang larong tumutugma sa iyong paghahanap", noBookmarksMatchFilters: "Walang bookmark na tumutugma sa iyong mga filter", noBookmarksYet: "Wala pang bookmark", libraryWaiting: "Naghihintay ang iyong library", tryAnotherTitlePlatform: "Sumubok ng ibang pamagat o platform." },
  fr: { searchSettings: "Rechercher dans les paramètres", noMatchingSections: "Aucune section correspondante", connected: "Connecté", notConnected: "Non connecté", connect: "Connecter", disconnect: "Déconnecter", disconnecting: "Déconnexion…", closeSettings: "Fermer les paramètres", noGamesMatchSearch: "Aucun jeu ne correspond à votre recherche", noBookmarksMatchFilters: "Aucun favori ne correspond à vos filtres", noBookmarksYet: "Aucun favori pour le moment", libraryWaiting: "Votre bibliothèque vous attend", tryAnotherTitlePlatform: "Essayez un autre titre ou une autre plateforme." },
  hi: { searchSettings: "सेटिंग खोजें", noMatchingSections: "कोई मेल खाता अनुभाग नहीं", connected: "कनेक्ट किया गया", notConnected: "कनेक्ट नहीं है", connect: "कनेक्ट करें", disconnect: "डिस्कनेक्ट करें", disconnecting: "डिस्कनेक्ट हो रहा है…", closeSettings: "सेटिंग बंद करें", noGamesMatchSearch: "आपकी खोज से कोई गेम मेल नहीं खाता", noBookmarksMatchFilters: "आपके फ़िल्टर से कोई बुकमार्क मेल नहीं खाता", noBookmarksYet: "अभी कोई बुकमार्क नहीं", libraryWaiting: "आपकी लाइब्रेरी तैयार है", tryAnotherTitlePlatform: "कोई दूसरा शीर्षक या प्लेटफ़ॉर्म आज़माएँ।" },
  hu: { searchSettings: "Keresés a beállítások között", noMatchingSections: "Nincs egyező szakasz", connected: "Csatlakoztatva", notConnected: "Nincs csatlakoztatva", connect: "Csatlakozás", disconnect: "Leválasztás", disconnecting: "Leválasztás…", closeSettings: "Beállítások bezárása", noGamesMatchSearch: "Egy játék sem felel meg a keresésnek", noBookmarksMatchFilters: "Egy könyvjelző sem felel meg a szűrőknek", noBookmarksYet: "Még nincsenek könyvjelzők", libraryWaiting: "A könyvtárad készen áll", tryAnotherTitlePlatform: "Próbálj másik címet vagy platformot." },
  id: { searchSettings: "Cari pengaturan", noMatchingSections: "Tidak ada bagian yang cocok", connected: "Terhubung", notConnected: "Tidak terhubung", connect: "Hubungkan", disconnect: "Putuskan", disconnecting: "Memutuskan…", closeSettings: "Tutup pengaturan", noGamesMatchSearch: "Tidak ada game yang cocok dengan pencarian", noBookmarksMatchFilters: "Tidak ada bookmark yang cocok dengan filter", noBookmarksYet: "Belum ada bookmark", libraryWaiting: "Library Anda menunggu", tryAnotherTitlePlatform: "Coba judul atau platform lain." },
  it: { searchSettings: "Cerca nelle impostazioni", noMatchingSections: "Nessuna sezione corrispondente", connected: "Connesso", notConnected: "Non connesso", connect: "Connetti", disconnect: "Disconnetti", disconnecting: "Disconnessione…", closeSettings: "Chiudi impostazioni", noGamesMatchSearch: "Nessun gioco corrisponde alla ricerca", noBookmarksMatchFilters: "Nessun segnalibro corrisponde ai filtri", noBookmarksYet: "Nessun segnalibro", libraryWaiting: "La tua libreria ti aspetta", tryAnotherTitlePlatform: "Prova un altro titolo o una piattaforma diversa." },
  ja: { searchSettings: "設定を検索", noMatchingSections: "一致するセクションがありません", connected: "接続済み", notConnected: "未接続", connect: "接続", disconnect: "切断", disconnecting: "切断中…", closeSettings: "設定を閉じる", noGamesMatchSearch: "検索に一致するゲームはありません", noBookmarksMatchFilters: "フィルターに一致するブックマークはありません", noBookmarksYet: "ブックマークはまだありません", libraryWaiting: "ライブラリを準備しています", tryAnotherTitlePlatform: "別のタイトルまたはプラットフォームをお試しください。" },
  ko: { searchSettings: "설정 검색", noMatchingSections: "일치하는 섹션이 없습니다", connected: "연결됨", notConnected: "연결되지 않음", connect: "연결", disconnect: "연결 해제", disconnecting: "연결 해제 중…", closeSettings: "설정 닫기", noGamesMatchSearch: "검색과 일치하는 게임이 없습니다", noBookmarksMatchFilters: "필터와 일치하는 북마크가 없습니다", noBookmarksYet: "아직 북마크가 없습니다", libraryWaiting: "라이브러리가 준비되었습니다", tryAnotherTitlePlatform: "다른 제목이나 플랫폼을 시도하세요." },
  ms: { searchSettings: "Cari tetapan", noMatchingSections: "Tiada bahagian yang sepadan", connected: "Disambungkan", notConnected: "Tidak disambungkan", connect: "Sambung", disconnect: "Putuskan sambungan", disconnecting: "Memutuskan sambungan…", closeSettings: "Tutup tetapan", noGamesMatchSearch: "Tiada permainan sepadan dengan carian anda", noBookmarksMatchFilters: "Tiada penanda halaman sepadan dengan penapis anda", noBookmarksYet: "Belum ada penanda halaman", libraryWaiting: "Pustaka anda sedang menunggu", tryAnotherTitlePlatform: "Cuba tajuk atau platform lain." },
  nl: { searchSettings: "Instellingen doorzoeken", noMatchingSections: "Geen overeenkomende secties", connected: "Verbonden", notConnected: "Niet verbonden", connect: "Verbinden", disconnect: "Verbinding verbreken", disconnecting: "Verbinding verbreken…", closeSettings: "Instellingen sluiten", noGamesMatchSearch: "Geen games komen overeen met je zoekopdracht", noBookmarksMatchFilters: "Geen bladwijzers komen overeen met je filters", noBookmarksYet: "Nog geen bladwijzers", libraryWaiting: "Je bibliotheek staat klaar", tryAnotherTitlePlatform: "Probeer een andere titel of een ander platform." },
  nb: { searchSettings: "Søk i innstillinger", noMatchingSections: "Ingen samsvarende inndelinger", connected: "Tilkoblet", notConnected: "Ikke tilkoblet", connect: "Koble til", disconnect: "Koble fra", disconnecting: "Kobler fra…", closeSettings: "Lukk innstillinger", noGamesMatchSearch: "Ingen spill samsvarer med søket ditt", noBookmarksMatchFilters: "Ingen bokmerker samsvarer med filtrene dine", noBookmarksYet: "Ingen bokmerker ennå", libraryWaiting: "Biblioteket ditt venter", tryAnotherTitlePlatform: "Prøv en annen tittel eller plattform." },
  pl: { searchSettings: "Szukaj w ustawieniach", noMatchingSections: "Brak pasujących sekcji", connected: "Połączono", notConnected: "Nie połączono", connect: "Połącz", disconnect: "Rozłącz", disconnecting: "Rozłączanie…", closeSettings: "Zamknij ustawienia", noGamesMatchSearch: "Żadne gry nie pasują do wyszukiwania", noBookmarksMatchFilters: "Żadne zakładki nie pasują do filtrów", noBookmarksYet: "Brak zakładek", libraryWaiting: "Twoja biblioteka czeka", tryAnotherTitlePlatform: "Spróbuj innego tytułu lub platformy." },
  "pt-PT": { searchSettings: "Pesquisar nas definições", noMatchingSections: "Nenhuma secção correspondente", connected: "Ligado", notConnected: "Não ligado", connect: "Ligar", disconnect: "Desligar", disconnecting: "A desligar…", closeSettings: "Fechar definições", noGamesMatchSearch: "Nenhum jogo corresponde à pesquisa", noBookmarksMatchFilters: "Nenhum marcador corresponde aos filtros", noBookmarksYet: "Ainda não existem marcadores", libraryWaiting: "A sua biblioteca está à espera", tryAnotherTitlePlatform: "Experimente outro título ou plataforma." },
  "pt-BR": { searchSettings: "Pesquisar nas configurações", noMatchingSections: "Nenhuma seção correspondente", connected: "Conectado", notConnected: "Não conectado", connect: "Conectar", disconnect: "Desconectar", disconnecting: "Desconectando…", closeSettings: "Fechar configurações", noGamesMatchSearch: "Nenhum jogo corresponde à sua busca", noBookmarksMatchFilters: "Nenhum favorito corresponde aos filtros", noBookmarksYet: "Ainda não há favoritos", libraryWaiting: "Sua biblioteca está esperando", tryAnotherTitlePlatform: "Tente outro título ou plataforma." },
  ro: { searchSettings: "Caută în setări", noMatchingSections: "Nicio secțiune corespunzătoare", connected: "Conectat", notConnected: "Neconectat", connect: "Conectează", disconnect: "Deconectează", disconnecting: "Deconectare…", closeSettings: "Închide setările", noGamesMatchSearch: "Niciun joc nu corespunde căutării", noBookmarksMatchFilters: "Niciun marcaj nu corespunde filtrelor", noBookmarksYet: "Nu există încă marcaje", libraryWaiting: "Biblioteca te așteaptă", tryAnotherTitlePlatform: "Încearcă alt titlu sau altă platformă." },
  ru: { searchSettings: "Поиск в настройках", noMatchingSections: "Подходящие разделы не найдены", connected: "Подключено", notConnected: "Не подключено", connect: "Подключить", disconnect: "Отключить", disconnecting: "Отключение…", closeSettings: "Закрыть настройки", noGamesMatchSearch: "Игры по вашему запросу не найдены", noBookmarksMatchFilters: "Закладки по выбранным фильтрам не найдены", noBookmarksYet: "Закладок пока нет", libraryWaiting: "Ваша библиотека ждёт вас", tryAnotherTitlePlatform: "Попробуйте другое название или платформу." },
  sv: { searchSettings: "Sök i inställningar", noMatchingSections: "Inga matchande avsnitt", connected: "Ansluten", notConnected: "Inte ansluten", connect: "Anslut", disconnect: "Koppla från", disconnecting: "Kopplar från…", closeSettings: "Stäng inställningar", noGamesMatchSearch: "Inga spel matchar din sökning", noBookmarksMatchFilters: "Inga bokmärken matchar dina filter", noBookmarksYet: "Inga bokmärken ännu", libraryWaiting: "Ditt bibliotek väntar", tryAnotherTitlePlatform: "Prova en annan titel eller plattform." },
  th: { searchSettings: "ค้นหาการตั้งค่า", noMatchingSections: "ไม่มีส่วนที่ตรงกัน", connected: "เชื่อมต่อแล้ว", notConnected: "ยังไม่ได้เชื่อมต่อ", connect: "เชื่อมต่อ", disconnect: "ยกเลิกการเชื่อมต่อ", disconnecting: "กำลังยกเลิกการเชื่อมต่อ…", closeSettings: "ปิดการตั้งค่า", noGamesMatchSearch: "ไม่มีเกมที่ตรงกับการค้นหา", noBookmarksMatchFilters: "ไม่มีบุ๊กมาร์กที่ตรงกับตัวกรอง", noBookmarksYet: "ยังไม่มีบุ๊กมาร์ก", libraryWaiting: "คลังเกมของคุณพร้อมแล้ว", tryAnotherTitlePlatform: "ลองชื่อเกมหรือแพลตฟอร์มอื่น" },
  tr: { searchSettings: "Ayarları ara", noMatchingSections: "Eşleşen bölüm yok", connected: "Bağlandı", notConnected: "Bağlı değil", connect: "Bağlan", disconnect: "Bağlantıyı kes", disconnecting: "Bağlantı kesiliyor…", closeSettings: "Ayarları kapat", noGamesMatchSearch: "Aramanızla eşleşen oyun yok", noBookmarksMatchFilters: "Filtrelerinizle eşleşen yer imi yok", noBookmarksYet: "Henüz yer imi yok", libraryWaiting: "Kütüphaneniz sizi bekliyor", tryAnotherTitlePlatform: "Başka bir oyun adı veya platform deneyin." },
  uk: { searchSettings: "Пошук у налаштуваннях", noMatchingSections: "Відповідних розділів немає", connected: "Підключено", notConnected: "Не підключено", connect: "Підключити", disconnect: "Відключити", disconnecting: "Відключення…", closeSettings: "Закрити налаштування", noGamesMatchSearch: "Ігор за вашим запитом не знайдено", noBookmarksMatchFilters: "Закладок за фільтрами не знайдено", noBookmarksYet: "Закладок поки немає", libraryWaiting: "Ваша бібліотека чекає", tryAnotherTitlePlatform: "Спробуйте іншу назву або платформу." },
  vi: { searchSettings: "Tìm trong cài đặt", noMatchingSections: "Không có mục phù hợp", connected: "Đã kết nối", notConnected: "Chưa kết nối", connect: "Kết nối", disconnect: "Ngắt kết nối", disconnecting: "Đang ngắt kết nối…", closeSettings: "Đóng cài đặt", noGamesMatchSearch: "Không có trò chơi phù hợp với tìm kiếm", noBookmarksMatchFilters: "Không có dấu trang phù hợp với bộ lọc", noBookmarksYet: "Chưa có dấu trang", libraryWaiting: "Thư viện của bạn đã sẵn sàng", tryAnotherTitlePlatform: "Hãy thử tên trò chơi hoặc nền tảng khác." },
  "zh-CN": { searchSettings: "搜索设置", noMatchingSections: "没有匹配的分区", connected: "已连接", notConnected: "未连接", connect: "连接", disconnect: "断开连接", disconnecting: "正在断开连接…", closeSettings: "关闭设置", noGamesMatchSearch: "没有符合搜索条件的游戏", noBookmarksMatchFilters: "没有符合筛选条件的书签", noBookmarksYet: "暂无书签", libraryWaiting: "游戏库已准备就绪", tryAnotherTitlePlatform: "请尝试其他游戏名称或平台。" },
  "zh-TW": { searchSettings: "搜尋設定", noMatchingSections: "沒有符合的區段", connected: "已連線", notConnected: "未連線", connect: "連線", disconnect: "中斷連線", disconnecting: "正在中斷連線…", closeSettings: "關閉設定", noGamesMatchSearch: "沒有符合搜尋條件的遊戲", noBookmarksMatchFilters: "沒有符合篩選條件的書籤", noBookmarksYet: "尚無書籤", libraryWaiting: "遊戲庫已準備就緒", tryAnotherTitlePlatform: "請嘗試其他遊戲名稱或平台。" },
};

interface LocalizationContextValue {
  language: LanguageCode;
  setLanguage: (language: LanguageCode) => void;
  translate: (key: TranslationKey) => string;
}

const LocalizationContext = createContext<LocalizationContextValue | null>(null);
const languageStorageKey = "aog-language";

function isLanguageCode(value: string): value is LanguageCode {
  return supportedLanguages.some((language) => language.value === value);
}

function storedLanguage(): LanguageCode {
  try {
    const value = localStorage.getItem(languageStorageKey);
    return value && isLanguageCode(value) ? value : "en";
  } catch (error) {
    console.warn("Could not read the saved language; using English.", error);
    return "en";
  }
}

export function LocalizationProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(storedLanguage);
  const setLanguage = useCallback((next: LanguageCode) => {
    try {
      localStorage.setItem(languageStorageKey, next);
    } catch (error) {
      console.error("Could not save the selected language.", error);
    }
    setLanguageState(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key && event.key !== languageStorageKey) return;
      if (event.newValue && isLanguageCode(event.newValue)) setLanguageState(event.newValue);
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const value = useMemo<LocalizationContextValue>(() => ({
    language,
    setLanguage,
    translate: (key) => {
      const index = translationKeys.indexOf(key);
      return translations[language][index] ?? additionalTranslations[language]?.[key] ?? english[key];
    },
  }), [language, setLanguage]);

  return <LocalizationContext.Provider value={value}>{children}</LocalizationContext.Provider>;
}

export function useLocalization(): LocalizationContextValue {
  const value = useContext(LocalizationContext);
  if (!value) throw new Error("useLocalization must be used inside LocalizationProvider.");
  return value;
}
