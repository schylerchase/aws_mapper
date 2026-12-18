// Compiled in the same helper as dialog.ps1. Never send global keystrokes to a picker.
public partial class MapperWindows {
 static void VerifyField(IntPtr dialog,IntPtr field,uint expected) {
   RequireDialog(dialog);
   uint pid;
   if(dialog==IntPtr.Zero || field==IntPtr.Zero || expected==0 ||
      GetWindowThreadProcessId(dialog,out pid)==0 || pid!=expected ||
      GetWindowThreadProcessId(field,out pid)==0 || pid!=expected ||
      !IsControl(dialog,field) || !WritableEdit(field) || NameField(dialog)!=field)
     throw new Exception("Filename control or owner changed");
 }

 static void VerifyName(IntPtr dialog,IntPtr field,uint expected,string target) {
   VerifyField(dialog,field,expected);
   var text=new System.Text.StringBuilder(4096);
   SendMessage(field,13,new IntPtr(text.Capacity),text);
   if(text.ToString()!=target)
     throw new Exception("Filename readback mismatch: expected "+target.Length+" characters, got "+text.Length);
 }

 public static void Fill(IntPtr dialog,IntPtr field,uint expected,string target) {
   if(String.IsNullOrEmpty(target)||target.Length>=4096)throw new Exception("Invalid picker target");
   VerifyField(dialog,field,expected);
   // WM_SETTEXT replaces the path in one operation, without depending on keyboard focus.
   if (SendMessage(field,12,IntPtr.Zero,target)==IntPtr.Zero)
     throw new Exception("Windows rejected the filename");
   VerifyName(dialog,field,expected,target);
   System.Threading.Thread.Sleep(100);
   VerifyName(dialog,field,expected,target);
 }
}
