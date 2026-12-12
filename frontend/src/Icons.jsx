import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowRightFromBracket, faArrowUpFromBracket, faArrowUpRightFromSquare,
  faBars, faBell, faBriefcase, faBuilding, faCalendarDays, faChartColumn,
  faCheck, faChevronDown, faCircleCheck, faCircleExclamation, faCircleInfo, faCircleMinus,
  faClock, faClockRotateLeft, faEllipsis, faEnvelope, faFileArrowUp, faFileCircleCheck,
  faDownload, faFileExcel, faFileLines, faHouse, faIdCard, faLanguage, faLocationDot, faMagnifyingGlass,
  faPaperPlane, faPause, faPen, faPlay, faPlugCircleXmark, faRotate, faShieldHalved,
  faSliders, faSpinner, faTableCellsLarge, faTrashCan, faUser, faUsers, faWandMagicSparkles,
  faXmark,
} from '@fortawesome/free-solid-svg-icons'

function sizedIcon(icon) {
  return function Icon({ size = 24, style, strokeWidth: _strokeWidth, ...props }) {
    return <FontAwesomeIcon icon={icon} aria-hidden="true" {...props} style={{ width: size, height: size, ...style }} />
  }
}

export const Bell = sizedIcon(faBell)
export const BriefcaseBusiness = sizedIcon(faBriefcase)
export const Building2 = sizedIcon(faBuilding)
export const CalendarDays = sizedIcon(faCalendarDays)
export const ChartNoAxesColumnIncreasing = sizedIcon(faChartColumn)
export const Check = sizedIcon(faCheck)
export const CheckCircle2 = sizedIcon(faCircleCheck)
export const ChevronDown = sizedIcon(faChevronDown)
export const CircleAlert = sizedIcon(faCircleExclamation)
export const CircleInfo = sizedIcon(faCircleInfo)
export const CircleMinus = sizedIcon(faCircleMinus)
export const Clock = sizedIcon(faClock)
export const ContactRound = sizedIcon(faIdCard)
export const Download = sizedIcon(faDownload)
export const Ellipsis = sizedIcon(faEllipsis)
export const ExternalLink = sizedIcon(faArrowUpRightFromSquare)
export const FileCheck2 = sizedIcon(faFileCircleCheck)
export const FileSpreadsheet = sizedIcon(faFileExcel)
export const FileText = sizedIcon(faFileLines)
export const FileUp = sizedIcon(faFileArrowUp)
export const History = sizedIcon(faClockRotateLeft)
export const Home = sizedIcon(faHouse)
export const Languages = sizedIcon(faLanguage)
export const LayoutDashboard = sizedIcon(faTableCellsLarge)
export const LoaderCircle = sizedIcon(faSpinner)
export const LogOut = sizedIcon(faArrowRightFromBracket)
export const Mail = sizedIcon(faEnvelope)
export const MailPlus = sizedIcon(faEnvelope)
export const MapPin = sizedIcon(faLocationDot)
export const Menu = sizedIcon(faBars)
export const Pause = sizedIcon(faPause)
export const Pencil = sizedIcon(faPen)
export const Play = sizedIcon(faPlay)
export const RefreshCw = sizedIcon(faRotate)
export const ScanText = sizedIcon(faFileLines)
export const Search = sizedIcon(faMagnifyingGlass)
export const Send = sizedIcon(faPaperPlane)
export const ShieldCheck = sizedIcon(faShieldHalved)
export const SlidersHorizontal = sizedIcon(faSliders)
export const Sparkles = sizedIcon(faWandMagicSparkles)
export const Trash2 = sizedIcon(faTrashCan)
export const Unplug = sizedIcon(faPlugCircleXmark)
export const Upload = sizedIcon(faArrowUpFromBracket)
export const UserRound = sizedIcon(faUser)
export const Users = sizedIcon(faUsers)
export const WandSparkles = sizedIcon(faWandMagicSparkles)
export const X = sizedIcon(faXmark)
