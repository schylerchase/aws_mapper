// Compiled with the window ownership checks in dialog.ps1, in a short-lived PowerShell process.
public partial class MapperWindows {
 [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size, time; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint process);
 public static string FocusBlock="no matching window";
 static bool Blocked(string reason) { FocusBlock=reason; return false; }
 public static bool CanRequestFocus(IntPtr window,uint expectedProcess) {
   uint process;
   var info=new LastInput { size=(uint)Marshal.SizeOf(typeof(LastInput)) };
   if(!(GetWindowThreadProcessId(window,out process)!=0 && process==expectedProcess))return Blocked("owner mismatch");
   if(!IsWindowEnabled(window))return Blocked("window disabled");
   if(!IsWindowVisible(window))return Blocked("window hidden");
   if(!GetLastInputInfo(ref info))return Blocked("input status unavailable");
   bool idle=unchecked(Environment.TickCount-(int)info.time)>=2000;
   FocusBlock=idle?"waiting for foreground":"recent input";
   return idle;
 }
 const uint WM_NCHITTEST=0x84, LEFTDOWN=2, LEFTUP=4;
 const int HTCAPTION=2;
 [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; }
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
 [StructLayout(LayoutKind.Sequential)] struct GuiInfo {
   public int size,flags;
   public IntPtr active,focus,capture,menuOwner,moveSize,caret;
   public Rect caretRect;
 }
 [StructLayout(LayoutKind.Sequential)] struct MouseInput {
   public int x,y,data;
   public uint flags,time;
   public UIntPtr extra;
 }
 [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public MouseInput mouse; }
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect rect);
 [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
 [DllImport("user32.dll")] static extern uint SendInput(uint n,Input[] input,int size);
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint id,ref GuiInfo info);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
 [DllImport("user32.dll")] static extern bool GetUserObjectInformationW(IntPtr h,int index,out int value,int size,out int needed);

 static bool IsCaption(IntPtr window,Point point) {
   if(point.x<short.MinValue || point.x>short.MaxValue || point.y<short.MinValue || point.y>short.MaxValue)return false;
   IntPtr hit,coords=new IntPtr((point.y<<16)|(point.x&0xffff));
   if (WindowFromPoint(point) != window) return false;
   return SendMessageTimeout(window, WM_NCHITTEST, IntPtr.Zero, coords, 2, 200, out hit) != IntPtr.Zero
       && hit.ToInt32() == HTCAPTION;
 }

 static Point? FindCaption(IntPtr window) {
   Rect rect;
   uint dpi=GetDpiForWindow(window);
   if(dpi==0 || !GetWindowRect(window,out rect))throw new Exception("No Mapper window bounds");
   foreach(int percent in new int[]{50,30,70,15,85}){
     var point=new Point{x=rect.left+(rect.right-rect.left)*percent/100,y=rect.top+(int)(18*dpi/96)};
     if(IsCaption(window,point))return point;
   }
   return null;
 }

 static void CheckDesktop(IntPtr foreground) {
   int active,needed;
   var gui=new GuiInfo{size=Marshal.SizeOf(typeof(GuiInfo))};
   if(!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),6,out active,4,out needed)||active==0)
     throw new Exception("Inactive input desktop");
   if(GetForegroundWindow()!=foreground || !GetGUIThreadInfo(0,ref gui) || gui.capture!=IntPtr.Zero ||
      gui.menuOwner!=IntPtr.Zero || gui.moveSize!=IntPtr.Zero || (gui.flags&30)!=0)
     throw new Exception("Desktop focus, capture or menu changed");
   foreach(int key in new int[]{1,2,4,5,6,16,17,18,91,92})
     if(GetAsyncKeyState(key)<0)throw new Exception("Mouse button or modifier held");
 }

 static bool CursorAt(Point target) {
   Point cursor;
   return GetCursorPos(out cursor)&&cursor.x==target.x&&cursor.y==target.y;
 }

 static void VerifyIdle(IntPtr window,uint pid,IntPtr foreground) {
   CheckDesktop(foreground);
   var info=new LastInput{size=(uint)Marshal.SizeOf(typeof(LastInput))};
   if(!CanRequestFocus(window,pid)||!GetLastInputInfo(ref info)||unchecked((uint)Environment.TickCount-info.time)<10000)
     throw new Exception("Mapper activation refused: recent activity or lost target");
 }

 static void ActivateCaption(IntPtr window,uint pid,IntPtr foreground,Point target) {
   Point original;
   if(!GetCursorPos(out original))throw new Exception("Cannot locate mouse");
   VerifyIdle(window,pid,foreground);
   if(!SetCursorPos(target.x,target.y))throw new Exception("Cannot target Mapper caption");
   try {
     CheckDesktop(foreground);
     uint owner;
     if(!IsCaption(window,target)||!IsWindowEnabled(window)||!IsWindowVisible(window)||
        GetWindowThreadProcessId(window,out owner)==0||owner!=pid||GetForegroundWindow()!=foreground||
        !CursorAt(target)||WindowFromPoint(target)!=window)throw new Exception("Mapper caption changed. No click sent.");
     var click=new Input[2];
     click[0].mouse.flags=LEFTDOWN;
     click[1].mouse.flags=LEFTUP;
     if(SendInput(2,click,Marshal.SizeOf(typeof(Input)))!=2)throw new Exception("Mapper caption click incomplete");
   } finally {
     if(CursorAt(target)&&!SetCursorPos(original.x,original.y))throw new Exception("Cannot restore mouse position");
   }
 }

 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
 // SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER.
 const uint KeepBoundsAndFocus=0x0001|0x0002|0x0010|0x0200;
 const int ExStyle=-20, Topmost=8;
 public static bool RaisedCaption;

 static void ExposeCaption(IntPtr window,uint pid,IntPtr foreground) {
   Point? target=FindCaption(window);
   if(target.HasValue){
     ActivateCaption(window,pid,foreground,target.Value);
     return;
   }
   if((GetWindowLong(window,ExStyle)&Topmost)!=0)throw new Exception("Mapper already on top but caption unavailable");
   VerifyIdle(window,pid,foreground);
   if(!SetWindowPos(window,new IntPtr(-1),0,0,0,0,KeepBoundsAndFocus))
     throw new Exception("Cannot expose verified Mapper caption");
   try {
     RaisedCaption=true;
     target=FindCaption(window);
     if(!target.HasValue)throw new Exception("Mapper caption still covered. No click sent.");
     ActivateCaption(window,pid,foreground,target.Value);
     // SendInput queues the click. Keep the verified target exposed until Windows processes it.
     for(int n=0;n<40 && GetForegroundWindow()!=window;n++)System.Threading.Thread.Sleep(20);
   } finally {
     uint owner;
     if(GetWindowThreadProcessId(window,out owner)!=0 && owner==pid &&
        !SetWindowPos(window,new IntPtr(-2),0,0,0,0,KeepBoundsAndFocus))
       throw new Exception("Cannot restore Mapper window order");
   }
 }

 public static void ClickCaption(IntPtr window,uint pid,IntPtr foreground) {
   if(!CanRequestFocus(window,pid))throw new Exception("Unsafe Mapper focus target");
   if(GetForegroundWindow()==window)return;
   var previous=SetThreadDpiAwarenessContext(new IntPtr(-4));
   if(previous==IntPtr.Zero)throw new Exception("Cannot verify screen coordinates");
   try {ExposeCaption(window,pid,foreground);}
   finally {SetThreadDpiAwarenessContext(previous);}
 }
}
