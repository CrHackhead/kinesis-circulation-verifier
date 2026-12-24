import { createRoot } from 'react-dom/client';
import 'bulma/css/bulma.min.css';
import '../styles.css';
import './tools.css';
import ToolsApp from './ToolsApp';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The #root element is missing from tools.html.');

createRoot(rootElement).render(<ToolsApp />);
