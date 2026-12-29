# Мост вызывается со страницы кассы по именам методов.
-keepattributes RuntimeVisibleAnnotations
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# В отчётах об ошибках остаются номера строк.
-keepattributes SourceFile,LineNumberTable
