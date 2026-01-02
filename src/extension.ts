import * as vscode from "vscode";
import * as path from "path";
import * as http from "http";

export function activate(context: vscode.ExtensionContext) {
  console.log("AI Copilot activated");

  const provider = new AICopilotViewProvider(context.extensionUri);
  
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      AICopilotViewProvider.viewType,
      provider
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("aiCopilot.explainCode", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const selection = editor.document.getText(editor.selection);
      if (selection) {
        provider.sendPrompt(`Explain this code:\n\n${selection}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("aiCopilot.fixCode", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const selection = editor.document.getText(editor.selection);
      if (selection) {
        provider.sendPrompt(`Find and fix bugs in this code:\n\n${selection}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("aiCopilot.optimizeCode", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const selection = editor.document.getText(editor.selection);
      if (selection) {
        provider.sendPrompt(`Optimize this code:\n\n${selection}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("aiCopilot.addComments", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const selection = editor.document.getText(editor.selection);
      if (selection) {
        provider.sendPrompt(`Add detailed comments to this code:\n\n${selection}`);
      }
    })
  );
}

class AICopilotViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "aiCopilot.chatView";
  private _view?: vscode.WebviewView;

  constructor(private readonly _extensionUri: vscode.Uri) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (data) => {
      switch (data.type) {
        case "sendPrompt":
          await this.handlePrompt(data.value);
          break;
        case "clearChat":
          break;
      }
    });
  }

  public sendPrompt(prompt: string) {
    if (this._view) {
      this._view.webview.postMessage({
        type: "addUserMessage",
        value: prompt,
      });
      this.handlePrompt(prompt);
    }
  }

  private async handlePrompt(prompt: string) {
    try {
      console.log("Handling prompt:", prompt);
      
      this._view?.webview.postMessage({ type: "showTyping" });

      const editor = vscode.window.activeTextEditor;
      let context = "";
      
      if (editor) {
        const fileName = path.basename(editor.document.fileName);
        const fileContent = editor.document.getText();
        const language = editor.document.languageId;
        
        context = `Current file: ${fileName} (${language})\n\n`;
        
        if (fileContent.length < 2000) {
          context += `File content:\n${fileContent}\n\n`;
        }
      }

      const fullPrompt = `${context}User request: ${prompt}

Instructions:
- If asked to create a file, respond with JSON: {"action": "createFile", "path": "filename.ext", "content": "file content"}
- If asked to modify code, respond with JSON: {"action": "replaceCode", "code": "new code here"}
- If asked to insert code at cursor, respond with JSON: {"action": "insertCode", "code": "code to insert"}
- For explanations or general questions, just respond normally
- Be concise and helpful`;

      console.log("Fetching from Ollama...");
      const response = await this.fetchOllama(fullPrompt);
      console.log("Got response length:", response.length);
      
      this._view?.webview.postMessage({ type: "hideTyping" });

      try {
        const action = JSON.parse(response);
        await this.handleAction(action);
        
        this._view?.webview.postMessage({
          type: "addAIMessage",
          value: `✓ Action completed: ${action.action}`,
        });
      } catch {
        this._view?.webview.postMessage({
          type: "addAIMessage",
          value: response,
        });
      }
    } catch (error) {
      console.error("Error in handlePrompt:", error);
      this._view?.webview.postMessage({ type: "hideTyping" });
      
      let errorMessage = "Unknown error occurred";
      if (error instanceof Error) {
        errorMessage = error.message;
        
        if (errorMessage.includes("ECONNREFUSED")) {
          errorMessage = "⚠️ Cannot connect to Ollama. Please make sure Ollama is running.\n\nRun: ollama serve";
        }
      }
      
      this._view?.webview.postMessage({
        type: "addAIMessage",
        value: `Error: ${errorMessage}`,
      });
    }
  }

  private async handleAction(action: any) {
    switch (action.action) {
      case "createFile":
        await this.createFile(action.path, action.content);
        break;
      case "replaceCode":
        await this.replaceCode(action.code);
        break;
      case "insertCode":
        await this.insertCode(action.code);
        break;
    }
  }

  private async createFile(filePath: string, content: string) {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
      vscode.window.showErrorMessage("No workspace folder open");
      return;
    }

    const fullPath = vscode.Uri.joinPath(workspaceFolder.uri, filePath);
    
    await vscode.workspace.fs.writeFile(
      fullPath,
      Buffer.from(content, "utf8")
    );

    const document = await vscode.workspace.openTextDocument(fullPath);
    await vscode.window.showTextDocument(document);

    vscode.window.showInformationMessage(`Created file: ${filePath}`);
  }

  private async replaceCode(code: string) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("No active editor");
      return;
    }

    const selection = editor.selection;
    
    await editor.edit((editBuilder) => {
      if (selection.isEmpty) {
        const fullRange = new vscode.Range(
          editor.document.positionAt(0),
          editor.document.positionAt(editor.document.getText().length)
        );
        editBuilder.replace(fullRange, code);
      } else {
        editBuilder.replace(selection, code);
      }
    });
  }

  private async insertCode(code: string) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("No active editor");
      return;
    }

    await editor.edit((editBuilder) => {
      editBuilder.insert(editor.selection.active, code);
    });
  }

  private async fetchOllama(prompt: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const postData = JSON.stringify({
        model: "deepseek-coder:latest",
        prompt: prompt,
        stream: false,
      });

      const options = {
        hostname: "localhost",
        port: 11434,
        path: "/api/generate",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(postData),
        },
        timeout: 120000, // 2 minute timeout
      };

      const req = http.request(options, (res) => {
        let data = "";

        res.on("data", (chunk) => {
          data += chunk;
        });

        res.on("end", () => {
          console.log("Ollama status code:", res.statusCode);
          console.log("Raw response (first 500 chars):", data.substring(0, 500));
          
          if (res.statusCode !== 200) {
            reject(new Error(`Ollama returned status ${res.statusCode}: ${data}`));
            return;
          }

          try {
            // Parse the response
            const parsed = JSON.parse(data);
            console.log("Parsed response keys:", Object.keys(parsed));
            
            // Check for response field
            if (parsed.response !== undefined) {
              const responseText = parsed.response.trim();
              console.log("Response text length:", responseText.length);
              resolve(responseText);
            } else if (parsed.message) {
              // Some versions use 'message' instead
              resolve(parsed.message.trim());
            } else {
              console.error("Unexpected response structure:", parsed);
              reject(new Error(`Unexpected Ollama response format. Keys: ${Object.keys(parsed).join(', ')}`));
            }
          } catch (error) {
            console.error("JSON parse error:", error);
            console.error("Raw data:", data);
            reject(new Error(`Failed to parse Ollama response: ${error instanceof Error ? error.message : 'Unknown error'}`));
          }
        });
      });

      req.on("error", (error) => {
        console.error("Request error:", error);
        reject(new Error(`Ollama connection error: ${error.message}`));
      });

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("Ollama request timed out after 2 minutes"));
      });

      req.write(postData);
      req.end();
    });
  }

  private _getHtmlForWebview(webview: vscode.Webview) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>AI Copilot</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background: var(--vscode-editor-background);
            height: 100vh;
            display: flex;
            flex-direction: column;
        }
        #header {
            padding: 12px;
            border-bottom: 1px solid var(--vscode-panel-border);
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        #header h3 { font-size: 14px; font-weight: 600; }
        #clearBtn {
            background: none;
            border: none;
            color: var(--vscode-foreground);
            cursor: pointer;
            padding: 4px 8px;
            font-size: 12px;
        }
        #clearBtn:hover { background: var(--vscode-button-hoverBackground); }
        #chatContainer {
            flex: 1;
            overflow-y: auto;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .message {
            padding: 10px 12px;
            border-radius: 6px;
            max-width: 90%;
            word-wrap: break-word;
            line-height: 1.5;
            white-space: pre-wrap;
        }
        .user-message {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            align-self: flex-end;
        }
        .ai-message {
            background: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            align-self: flex-start;
        }
        .ai-message pre {
            background: var(--vscode-textCodeBlock-background);
            padding: 8px;
            border-radius: 4px;
            overflow-x: auto;
            margin: 8px 0;
        }
        .ai-message code {
            font-family: var(--vscode-editor-font-family);
            font-size: 12px;
        }
        #typing {
            display: none;
            padding: 10px 12px;
            background: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            border-radius: 6px;
            max-width: 90%;
            align-self: flex-start;
        }
        #typing.show { display: block; }
        #inputContainer {
            padding: 12px;
            border-top: 1px solid var(--vscode-panel-border);
            display: flex;
            gap: 8px;
        }
        #promptInput {
            flex: 1;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 8px 12px;
            border-radius: 4px;
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            resize: none;
            min-height: 36px;
            max-height: 120px;
        }
        #promptInput:focus {
            outline: none;
            border-color: var(--vscode-focusBorder);
        }
        #sendBtn {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 8px 16px;
            border-radius: 4px;
            cursor: pointer;
            font-weight: 500;
        }
        #sendBtn:hover { background: var(--vscode-button-hoverBackground); }
        #sendBtn:disabled { opacity: 0.5; cursor: not-allowed; }
        .quick-actions {
            padding: 0 12px 12px 12px;
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        }
        .quick-action-btn {
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
            border: none;
            padding: 4px 10px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 11px;
        }
        .quick-action-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
    </style>
</head>
<body>
    <div id="header">
        <h3>🤖 AI Copilot</h3>
        <button id="clearBtn">Clear Chat</button>
    </div>
    
    <div class="quick-actions">
        <button class="quick-action-btn" onclick="quickPrompt('Explain the selected code')">Explain</button>
        <button class="quick-action-btn" onclick="quickPrompt('Find bugs in the selected code')">Find Bugs</button>
        <button class="quick-action-btn" onclick="quickPrompt('Add comments to the selected code')">Add Comments</button>
        <button class="quick-action-btn" onclick="quickPrompt('Optimize the selected code')">Optimize</button>
        <button class="quick-action-btn" onclick="quickPrompt('Write unit tests for the selected code')">Write Tests</button>
    </div>

    <div id="chatContainer"></div>
    <div id="typing">AI is thinking...</div>

    <div id="inputContainer">
        <textarea id="promptInput" placeholder="Ask AI to create files, modify code, explain concepts..."></textarea>
        <button id="sendBtn">Send</button>
    </div>

    <script>
        (function() {
            const vscode = acquireVsCodeApi();
            const chatContainer = document.getElementById('chatContainer');
            const promptInput = document.getElementById('promptInput');
            const sendBtn = document.getElementById('sendBtn');
            const clearBtn = document.getElementById('clearBtn');
            const typing = document.getElementById('typing');

            function addMessage(text, isUser) {
                const messageDiv = document.createElement('div');
                messageDiv.className = isUser ? 'message user-message' : 'message ai-message';
                messageDiv.textContent = text;
                chatContainer.appendChild(messageDiv);
                chatContainer.scrollTop = chatContainer.scrollHeight;
            }

            function sendPrompt() {
                const text = promptInput.value.trim();
                if (!text) return;

                console.log('Sending message:', text);
                addMessage(text, true);
                vscode.postMessage({ type: 'sendPrompt', value: text });
                promptInput.value = '';
                promptInput.style.height = 'auto';
            }

            function quickPrompt(text) {
                promptInput.value = text;
                sendPrompt();
            }

            window.quickPrompt = quickPrompt;

            sendBtn.addEventListener('click', sendPrompt);
            
            promptInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendPrompt();
                }
            });

            promptInput.addEventListener('input', () => {
                promptInput.style.height = 'auto';
                promptInput.style.height = promptInput.scrollHeight + 'px';
            });

            clearBtn.addEventListener('click', () => {
                chatContainer.innerHTML = '';
                vscode.postMessage({ type: 'clearChat' });
            });

            window.addEventListener('message', (event) => {
                const message = event.data;
                switch (message.type) {
                    case 'addUserMessage':
                        addMessage(message.value, true);
                        break;
                    case 'addAIMessage':
                        addMessage(message.value, false);
                        break;
                    case 'showTyping':
                        typing.classList.add('show');
                        chatContainer.scrollTop = chatContainer.scrollHeight;
                        break;
                    case 'hideTyping':
                        typing.classList.remove('show');
                        break;
                }
            });

            addMessage('👋 Hi! I can help you with:\\n\\n• Creating new files\\n• Modifying code\\n• Explaining concepts\\n• Finding bugs\\n• Writing tests\\n\\nJust ask!', false);
        })();
    </script>
</body>
</html>`;
  }
}

export function deactivate() {}